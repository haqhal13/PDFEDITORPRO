import React, { useEffect, useRef, useCallback, useState } from 'react';
import type { PDFPageProxy } from 'pdfjs-dist/types/src/display/api';
import { renderPageToCanvas } from '../utils/pdfParser';
import { useEditor } from '../context/EditorContext';
import { wrapParagraph } from '../utils/paragraphs';
import { canvasFont } from '../utils/embeddedFonts';
import type { TextItemData, ImageItemData, ParagraphData } from '../types';

// Shared canvas context for measuring text extent (overlay box sizing).
let _measureCtx: CanvasRenderingContext2D | null = null;
function measureWidth(text: string, font: string): number {
  if (!_measureCtx) _measureCtx = document.createElement('canvas').getContext('2d');
  if (!_measureCtx) return text.length * 8;
  _measureCtx.font = font;
  return _measureCtx.measureText(text).width;
}

interface PDFPageProps {
  page: PDFPageProxy;
  pageIndex: number;
  scale: number;
  width: number;
  height: number;
  textItems: TextItemData[];
  imageItems: ImageItemData[];
  paragraphs: ParagraphData[];
  fontsVersion: number;
  onImageClick: (item: ImageItemData, pageIndex: number) => void;
}

export default function PDFPage({
  page,
  pageIndex,
  scale,
  width,
  height,
  textItems,
  imageItems,
  paragraphs,
  fontsVersion,
  onImageClick,
}: PDFPageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const patchCanvasRef = useRef<HTMLCanvasElement>(null);
  // Cache of loaded replacement images so the patch canvas can draw them
  // synchronously — otherwise each redraw (e.g. while dragging) clears to white
  // and the async onload repaints a frame later, making the image flash white.
  const imgCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const { state, dispatch, getChange, getTextForElement, getTextForParagraph } = useEditor();

  // ---- Drag-to-move ----
  type ElType = 'text' | 'image' | 'paragraph';
  const [liveDrag, setLiveDrag] = useState<{ id: string; dxCanvas: number; dyCanvas: number } | null>(null);
  const dragRef = useRef<{
    id: string; type: ElType; startX: number; startY: number;
    baseDxC: number; baseDyC: number; curDx: number; curDy: number; moved: boolean; movable: boolean;
  } | null>(null);

  // Committed drag offset (PDF points) → canvas pixels. PDF +y is up, canvas +y is down.
  const committedOffset = useCallback((id: string) => {
    const ch = getChange(id) as { offsetXPdf?: number; offsetYPdf?: number } | undefined;
    const ox = ch?.offsetXPdf || 0;
    const oy = ch?.offsetYPdf || 0;
    return { dx: ox * scale, dy: -oy * scale };
  }, [getChange, scale]);

  // Committed + in-progress drag offset.
  const liveOffset = useCallback((id: string) => {
    const b = committedOffset(id);
    if (liveDrag?.id === id) return { dx: b.dx + liveDrag.dxCanvas, dy: b.dy + liveDrag.dyCanvas };
    return b;
  }, [committedOffset, liveDrag]);

  const isMovable = useCallback((type: ElType) => {
    if (type === 'paragraph') return state.tool === 'editParagraph';
    return state.tool === 'select'; // text & image move in Select tool
  }, [state.tool]);

  const onElPointerDown = useCallback((e: React.PointerEvent, id: string, type: ElType) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const b = committedOffset(id);
    dragRef.current = {
      id, type, startX: e.clientX, startY: e.clientY,
      baseDxC: b.dx, baseDyC: b.dy, curDx: 0, curDy: 0, moved: false, movable: isMovable(type),
    };
  }, [committedOffset, isMovable]);

  const onElPointerMove = useCallback((e: React.PointerEvent, id: string) => {
    const d = dragRef.current;
    if (!d || d.id !== id) return;
    d.curDx = e.clientX - d.startX;
    d.curDy = e.clientY - d.startY;
    if (Math.abs(d.curDx) > 2 || Math.abs(d.curDy) > 2) d.moved = true;
    if (d.movable && d.moved) setLiveDrag({ id, dxCanvas: d.curDx, dyCanvas: d.curDy });
  }, []);

  const onElPointerUp = useCallback((
    e: React.PointerEvent, id: string, type: ElType,
    item?: TextItemData, paragraph?: ParagraphData, image?: ImageItemData,
  ) => {
    const d = dragRef.current;
    dragRef.current = null;
    setLiveDrag(null);
    if (!d || d.id !== id) return;
    if (d.movable && d.moved) {
      const totalDxC = d.baseDxC + d.curDx;
      const totalDyC = d.baseDyC + d.curDy;
      dispatch({
        type: 'MOVE_ELEMENT',
        payload: {
          elementId: id, pageIndex, type,
          offsetXPdf: totalDxC / scale,
          offsetYPdf: -totalDyC / scale,
          item, paragraph,
        },
      });
    } else {
      // No drag → behave as a click (select; replace image if in that tool).
      dispatch({ type: 'SELECT_ELEMENT', payload: { pageIndex, elementId: id, type } });
      if (type === 'image' && image && state.tool === 'replaceImage') onImageClick(image, pageIndex);
    }
  }, [dispatch, pageIndex, scale, state.tool, onImageClick]);

  // Render page to canvas
  useEffect(() => {
    if (!canvasRef.current) return;
    renderPageToCanvas(page, canvasRef.current, scale);
  }, [page, scale]);

  // Re-render patches when changes update
  useEffect(() => {
    const patchCanvas = patchCanvasRef.current;
    if (!patchCanvas) return;
    patchCanvas.width = width;
    patchCanvas.height = height;
    const ctx = patchCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, width, height);

    // Render in two passes: clear ALL whiteout rectangles first, then draw ALL
    // text on top. Interleaving clear+draw per element lets one element's
    // widened/expanded whiteout paint over a neighbour's already-drawn text
    // (e.g. expand one box, then move an adjacent one → it goes white).

    // ---- Pass 1: whiteouts ----
    for (const item of textItems) {
      const change = getChange(item.id);
      if (change?.type !== 'text') continue;
      const fontSize = item.fontSize;
      const lineHeight = fontSize * 1.15;
      const lines = change.newText.split('\n');
      ctx.font = canvasFont(item.fontRef, item.fontFamily, item.fontStyle, item.fontWeight, fontSize);
      // Clear the original area, widened to fit a longer replacement so it sits
      // on clean background instead of colliding with neighbouring text. Pad
      // generously below the baseline (descenders) and on the sides (bearings)
      // so no part of the original glyphs peeks out behind the replacement.
      const extraLines = Math.max(0, lines.length - 1);
      const newWidth = lines.reduce((m, ln) => Math.max(m, ctx.measureText(ln).width), 0);
      const padX = Math.max(3, fontSize * 0.12);
      const padTop = Math.max(2, fontSize * 0.12);
      const padBot = Math.max(7, fontSize * 0.45);
      ctx.fillStyle = item.bgColor || 'white';
      ctx.fillRect(
        item.canvasX - padX,
        item.canvasY - padTop,
        Math.max(item.canvasWidth, newWidth) + padX * 2,
        fontSize + padTop + padBot + extraLines * lineHeight
      );
    }

    for (const para of paragraphs) {
      const change = getChange(para.id);
      if (change?.type !== 'paragraph') continue;
      const fontSize = para.fontSize;
      const lineHeight = (para.lineHeightPdf || fontSize / scale * 1.2) * scale;
      const measure = (s: string) => {
        ctx.font = canvasFont(para.fontRef, para.fontFamily, para.fontStyle, para.fontWeight, fontSize);
        return ctx.measureText(s).width;
      };
      const hangingIndent =
        para.lines[0]?.bulletMarker && para.lines[0].textIndentPdfX > para.pdfX
          ? (para.lines[0].textIndentPdfX - para.pdfX) * scale
          : fontSize * 1.4;
      const wrapped = wrapParagraph(change.newText, {
        measure,
        pdfX: para.canvasX,
        maxWidth: para.canvasWidth,
        hangingIndent,
      });
      const drawCount = Math.max(wrapped.length, para.lines.length);
      // White out original + reflowed region (matching the page background)
      ctx.fillStyle = para.bgColor || 'white';
      ctx.fillRect(
        para.canvasX - 2,
        para.canvasY - 2,
        para.canvasWidth + 6,
        Math.max(para.canvasHeight, drawCount * lineHeight) + 4
      );
    }

    // ---- Pass 2: text on top of all whiteouts ----
    for (const item of textItems) {
      const change = getChange(item.id);
      if (change?.type !== 'text') continue;
      const fontSize = item.fontSize;
      const lineHeight = fontSize * 1.15;
      const lines = change.newText.split('\n');
      ctx.font = canvasFont(item.fontRef, item.fontFamily, item.fontStyle, item.fontWeight, fontSize);
      // Draw new text in the resolved family/weight/style/color, at the drag offset
      const off = liveOffset(item.id);
      ctx.fillStyle = item.color || 'black';
      lines.forEach((line, li) => {
        ctx.fillText(line, item.canvasX + off.dx, item.canvasY + off.dy + fontSize + li * lineHeight);
      });
    }

    for (const para of paragraphs) {
      const change = getChange(para.id);
      if (change?.type !== 'paragraph') continue;
      const fontSize = para.fontSize;
      const lineHeight = (para.lineHeightPdf || fontSize / scale * 1.2) * scale;
      const measure = (s: string) => {
        ctx.font = canvasFont(para.fontRef, para.fontFamily, para.fontStyle, para.fontWeight, fontSize);
        return ctx.measureText(s).width;
      };
      const hangingIndent =
        para.lines[0]?.bulletMarker && para.lines[0].textIndentPdfX > para.pdfX
          ? (para.lines[0].textIndentPdfX - para.pdfX) * scale
          : fontSize * 1.4;
      const wrapped = wrapParagraph(change.newText, {
        measure,
        pdfX: para.canvasX,
        maxWidth: para.canvasWidth,
        hangingIndent,
      });
      ctx.font = canvasFont(para.fontRef, para.fontFamily, para.fontStyle, para.fontWeight, fontSize);
      ctx.fillStyle = para.color || 'black';
      const poff = liveOffset(para.id);
      wrapped.forEach((wl, li) => {
        if (wl.text) ctx.fillText(wl.text, wl.pdfX + poff.dx, para.canvasY + poff.dy + fontSize + li * lineHeight);
      });
    }

    for (const item of imageItems) {
      const change = getChange(item.id);
      if (change?.type === 'image' && change.previewUrl) {
        const ioff = liveOffset(item.id);
        const drawImg = (image: HTMLImageElement) => {
          // Clear original spot, then draw the replacement at the drag offset.
          ctx.fillStyle = 'white';
          ctx.fillRect(item.canvasX, item.canvasY, item.canvasWidth, item.canvasHeight);
          ctx.drawImage(image, item.canvasX + ioff.dx, item.canvasY + ioff.dy, item.canvasWidth, item.canvasHeight);
        };
        const cache = imgCacheRef.current;
        let img = cache.get(change.previewUrl);
        if (img && img.complete && img.naturalWidth > 0) {
          drawImg(img); // already loaded → draw synchronously, no white flash
        } else {
          if (!img) {
            img = new Image();
            img.src = change.previewUrl;
            cache.set(change.previewUrl, img);
          }
          // First load only: clear the spot now, paint once it's ready.
          ctx.fillStyle = 'white';
          ctx.fillRect(item.canvasX, item.canvasY, item.canvasWidth, item.canvasHeight);
          img.onload = () => drawImg(img!);
        }
      }
    }
  }, [state.changes, textItems, imageItems, paragraphs, scale, width, height, getChange, liveOffset, fontsVersion]);

  const isSelected = (id: string) =>
    state.selectedElement?.elementId === id && state.selectedElement?.pageIndex === pageIndex;

  return (
    <div
      className="relative shadow-2xl rounded-sm overflow-hidden bg-white flex-shrink-0"
      style={{ width, height }}
    >
      {/* Base PDF render */}
      <canvas ref={canvasRef} className="absolute top-0 left-0" style={{ width, height }} />

      {/* Patch canvas (white-outs + new text/image previews) */}
      <canvas
        ref={patchCanvasRef}
        className="absolute top-0 left-0 pointer-events-none"
        style={{ width, height }}
      />

      {/* Image overlays */}
      {(state.tool === 'replaceImage' || state.tool === 'select') &&
        imageItems.map((item) => {
          const change = getChange(item.id);
          const hasChange = change?.type === 'image';
          const off = liveOffset(item.id);
          return (
            <div
              key={item.id}
              className={`image-overlay ${isSelected(item.id) ? 'selected' : ''} ${hasChange ? 'border-amber-400 border-2' : ''}`}
              style={{
                left: item.canvasX + off.dx,
                top: item.canvasY + off.dy,
                width: item.canvasWidth,
                height: item.canvasHeight,
                cursor: state.tool === 'select' ? 'move' : 'pointer',
              }}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => onElPointerDown(e, item.id, 'image')}
              onPointerMove={(e) => onElPointerMove(e, item.id)}
              onPointerUp={(e) => onElPointerUp(e, item.id, 'image', undefined, undefined, item)}
              title={state.tool === 'select' ? 'Drag to move image' : 'Click to replace image'}
            >
              {hasChange && (
                <div className="absolute top-1 right-1 bg-amber-500 text-white text-xs rounded px-1 py-0.5 leading-none">
                  Replaced
                </div>
              )}
              {state.tool === 'replaceImage' && !hasChange && (
                <div className="absolute inset-0 flex items-center justify-center opacity-0 hover:opacity-100 transition-opacity">
                  <div className="bg-sky-600 text-white text-xs rounded-lg px-2 py-1">
                    Replace
                  </div>
                </div>
              )}
            </div>
          );
        })}

      {/* Text overlays */}
      {(state.tool === 'editText' || state.tool === 'select') &&
        textItems.map((item) => {
          const change = getChange(item.id);
          const hasChange = change?.type === 'text';
          const off = liveOffset(item.id);
          // Grow the box to fit a longer/multi-line replacement so the outline
          // and hit area match the rendered text.
          let boxW = item.canvasWidth;
          let boxH = item.canvasHeight;
          if (change?.type === 'text') {
            const fontStr = canvasFont(item.fontRef, item.fontFamily, item.fontStyle, item.fontWeight, item.fontSize);
            const lines = change.newText.split('\n');
            const lineHeight = item.fontSize * 1.15;
            const measured = lines.reduce((m, l) => Math.max(m, measureWidth(l, fontStr)), 0);
            boxW = Math.max(item.canvasWidth, measured);
            boxH = Math.max(item.canvasHeight, lines.length * lineHeight);
          }
          return (
            <div
              key={item.id}
              className={`absolute transition-colors duration-100 ${
                isSelected(item.id)
                  ? 'bg-sky-400/20 outline outline-2 outline-sky-400 rounded-sm'
                  : hasChange
                  ? 'bg-amber-400/10 outline outline-1 outline-amber-400/50 rounded-sm'
                  : 'hover:bg-sky-400/10 hover:outline hover:outline-1 hover:outline-sky-400/30 rounded-sm'
              }`}
              style={{
                left: item.canvasX + off.dx,
                top: item.canvasY + off.dy,
                width: Math.max(boxW, 8),
                height: boxH,
                cursor: state.tool === 'select' ? 'move' : 'text',
              }}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => onElPointerDown(e, item.id, 'text')}
              onPointerMove={(e) => onElPointerMove(e, item.id)}
              onPointerUp={(e) => onElPointerUp(e, item.id, 'text', item)}
              title={state.tool === 'select' ? 'Drag to move · click to select' : `Click to edit: "${item.text.slice(0, 40)}${item.text.length > 40 ? '…' : ''}"`}
            />
          );
        })}

      {/* Paragraph overlays */}
      {state.tool === 'editParagraph' &&
        paragraphs.map((para) => {
          const hasChange = getChange(para.id)?.type === 'paragraph';
          const off = liveOffset(para.id);
          return (
            <div
              key={para.id}
              className={`absolute transition-colors duration-100 rounded-sm ${
                isSelected(para.id)
                  ? 'bg-violet-400/20 outline outline-2 outline-violet-400'
                  : hasChange
                  ? 'bg-amber-400/10 outline outline-1 outline-amber-400/50'
                  : 'hover:bg-violet-400/10 hover:outline hover:outline-1 hover:outline-violet-400/40'
              }`}
              style={{
                left: para.canvasX - 2 + off.dx,
                top: para.canvasY - 2 + off.dy,
                width: para.canvasWidth + 4,
                height: para.canvasHeight + 4,
                cursor: 'move',
              }}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => onElPointerDown(e, para.id, 'paragraph')}
              onPointerMove={(e) => onElPointerMove(e, para.id)}
              onPointerUp={(e) => onElPointerUp(e, para.id, 'paragraph', undefined, para)}
              title={`Drag to move · click to edit${para.isList ? ' (list)' : ''}`}
            />
          );
        })}

      {/* Page number badge */}
      <div className="absolute bottom-2 right-2 bg-black/40 text-white text-xs px-2 py-0.5 rounded-full pointer-events-none">
        {page.pageNumber}
      </div>
    </div>
  );
}
