import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/types/src/display/api';
import { loadPDF, extractPageData } from './utils/pdfParser';
import type { EmbeddedFont } from './utils/pdfParser';
import { registerEmbeddedFonts } from './utils/embeddedFonts';
import { exportPDF, downloadPDF } from './utils/pdfExporter';
import { EditorProvider, useEditor } from './context/EditorContext';
import Toolbar from './components/Toolbar';
import PDFPage from './components/PDFPage';
import EditPanel from './components/EditPanel';
import PagePanel from './components/PagePanel';
import type { PageOp } from './components/PagePanel';
import DropZone from './components/DropZone';
import type { PageData, ImageItemData } from './types';

const imageInputRef = React.createRef<HTMLInputElement>();
const mergePDFInputRef = React.createRef<HTMLInputElement>();
let pendingImageReplace: { item: ImageItemData; pageIndex: number } | null = null;

function EditorApp() {
  const { state, dispatch } = useEditor();
  const [originalBytes, setOriginalBytes] = useState<ArrayBuffer | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [loadedPages, setLoadedPages] = useState<PDFPageProxy[]>([]);
  const [pageData, setPageData] = useState<PageData[]>([]);
  const [scale, setScale] = useState(1.5);
  const [isLoading, setIsLoading] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [pageOps, setPageOps] = useState<PageOp[]>([]);
  const [pageOrder, setPageOrder] = useState<number[]>([]);
  const [mergePDFs, setMergePDFs] = useState<{ name: string; bytes: ArrayBuffer }[]>([]);
  const [watermarkText, setWatermarkText] = useState('');
  const [showWatermark, setShowWatermark] = useState(false);
  // Pixel-perfect export: flatten edited text to image (identical in every viewer,
  // but not selectable). Off by default = selectable vector text.
  const [flattenText, setFlattenText] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [fileName, setFileName] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  // Embedded font programs collected during extraction, keyed by pdf.js font id.
  const fontStoreRef = useRef<Map<string, EmbeddedFont>>(new Map());
  // Bumped once embedded fonts are registered as FontFaces so canvases redraw
  // with the real font (FontFace loading is async).
  const [fontsVersion, setFontsVersion] = useState(0);

  const handleFileOpen = useCallback(async (file: File) => {
    setIsLoading(true);
    setLoadProgress(0);
    dispatch({ type: 'RESET' });
    setPageData([]);
    setLoadedPages([]);
    setPdfDoc(null);
    setPageOps([]);
    setPageOrder([]);
    setMergePDFs([]);
    setFileName(file.name);
    fontStoreRef.current = new Map();

    try {
      const buffer = await file.arrayBuffer();
      setOriginalBytes(buffer);
      dispatch({ type: 'SET_FILE_NAME', payload: file.name });

      const pdf = await loadPDF(buffer);
      setPdfDoc(pdf);

      const pages: PDFPageProxy[] = [];
      const data: PageData[] = [];
      const ops: PageOp[] = [];

      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        pages.push(page);
        const pd = await extractPageData(page, scale, i - 1, fontStoreRef.current);
        data.push(pd);
        ops.push({ deleted: false, rotation: 0 });
        setLoadProgress(Math.round((i / pdf.numPages) * 100));
        setLoadedPages([...pages]);
        setPageData([...data]);
      }

      setPageOps(ops);
      setPageOrder(Array.from({ length: pdf.numPages }, (_, i) => i));
      dispatch({ type: 'SET_PAGES', payload: data });

      // Register the original embedded fonts so the canvas renders with the exact
      // same font the exporter embeds (1:1 screen ↔ download).
      await registerEmbeddedFonts(fontStoreRef.current);
      setFontsVersion((v) => v + 1);
    } catch (e) {
      console.error('Failed to load PDF:', e);
      alert('Failed to load PDF. The file may be corrupted or password-protected.');
    } finally {
      setIsLoading(false);
    }
  }, [scale, dispatch]);

  // Re-extract when scale changes
  useEffect(() => {
    if (!pdfDoc || loadedPages.length === 0) return;
    (async () => {
      const data: PageData[] = [];
      for (let i = 0; i < loadedPages.length; i++) {
        const pd = await extractPageData(loadedPages[i], scale, i, fontStoreRef.current);
        data.push(pd);
      }
      setPageData(data);
      dispatch({ type: 'SET_PAGES', payload: data });
    })();
  }, [scale]);

  const handleScaleChange = useCallback((newScale: number) => {
    setScale(newScale);
    dispatch({ type: 'SET_SCALE', payload: newScale });
  }, [dispatch]);

  const handleImageReplace = useCallback((item: ImageItemData, pageIndex: number) => {
    pendingImageReplace = { item, pageIndex };
    imageInputRef.current?.click();
  }, []);

  const handleImageFileSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !pendingImageReplace) return;
    const { item, pageIndex } = pendingImageReplace;
    pendingImageReplace = null;

    const bytes = await file.arrayBuffer();
    const isJpg = file.type === 'image/jpeg' || /\.(jpg|jpeg)$/i.test(file.name);
    const previewUrl = URL.createObjectURL(file);

    dispatch({
      type: 'APPLY_IMAGE_CHANGE',
      payload: {
        elementId: item.id,
        pageIndex,
        item,
        newImageBytes: new Uint8Array(bytes),
        newImageType: isJpg ? 'jpg' : 'png',
        previewUrl,
      },
    });
    dispatch({ type: 'SELECT_ELEMENT', payload: { pageIndex, elementId: item.id, type: 'image' } });
    if (imageInputRef.current) imageInputRef.current.value = '';
  }, [dispatch]);

  const handleMergePDFSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const newMerges = await Promise.all(
      files.map(async (f) => ({ name: f.name, bytes: await f.arrayBuffer() }))
    );
    setMergePDFs((prev) => [...prev, ...newMerges]);
    if (mergePDFInputRef.current) mergePDFInputRef.current.value = '';
  }, []);

  const handleExport = useCallback(async () => {
    if (!originalBytes || isExporting) return;
    setIsExporting(true);
    try {
      const bytes = await exportPDF(originalBytes, {
        changes: state.changes,
        pageOps,
        pageOrder,
        mergePDFs: mergePDFs.map((m) => m.bytes),
        watermarkText: showWatermark ? watermarkText : undefined,
        embeddedFonts: Object.fromEntries(Array.from(fontStoreRef.current, ([k, v]) => [k, v.data])),
        flattenText,
      });
      const outName = fileName.replace(/\.pdf$/i, '') + '_edited.pdf';
      downloadPDF(bytes, outName);
    } catch (e) {
      console.error('Export error:', e);
      alert('Export failed. See console for details.');
    } finally {
      setIsExporting(false);
    }
  }, [originalBytes, isExporting, state.changes, pageOps, pageOrder, mergePDFs, showWatermark, watermarkText, fileName, flattenText]);

  const handleDeletePage = useCallback((idx: number) => {
    setPageOps((prev) => prev.map((op, i) => i === idx ? { ...op, deleted: !op.deleted } : op));
  }, []);

  const handleRotatePage = useCallback((idx: number, dir: 1 | -1) => {
    setPageOps((prev) => prev.map((op, i) => {
      if (i !== idx) return op;
      const newRot = ((op.rotation + dir * 90) % 360 + 360) % 360 as 0 | 90 | 180 | 270;
      return { ...op, rotation: newRot };
    }));
  }, []);

  const handleMovePage = useCallback((from: number, to: number) => {
    if (to < 0 || to >= pageOrder.length) return;
    setPageOrder((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  }, [pageOrder.length]);

  const handleReset = useCallback(() => {
    dispatch({ type: 'RESET' });
    setOriginalBytes(null);
    setPdfDoc(null);
    setLoadedPages([]);
    setPageData([]);
    setPageOps([]);
    setPageOrder([]);
    setMergePDFs([]);
    setFileName('');
    fontStoreRef.current = new Map();
  }, [dispatch]);

  const hasFile = loadedPages.length > 0;
  const changeCount = state.changes.size;
  const deletedCount = pageOps.filter((op) => op.deleted).length;
  const totalOps = changeCount + deletedCount + (showWatermark && watermarkText ? 1 : 0) + mergePDFs.length;

  return (
    <div className="flex flex-col h-screen overflow-hidden">
      {/* Hidden inputs */}
      <input ref={imageInputRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={handleImageFileSelected} />
      <input ref={mergePDFInputRef} type="file" accept=".pdf,application/pdf" multiple className="hidden" onChange={handleMergePDFSelect} />

      {/* Header */}
      <header className="flex items-center justify-between px-4 h-14 bg-[#0d1b2a] border-b border-slate-800 flex-shrink-0 z-20">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-sky-600 rounded-lg flex items-center justify-center">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
              <line x1="16" y1="13" x2="8" y2="13"/>
              <line x1="16" y1="17" x2="8" y2="17"/>
            </svg>
          </div>
          <span className="font-bold text-white text-lg tracking-tight">PDF Editor Pro</span>
          {fileName && <span className="text-slate-400 text-sm max-w-xs truncate">{fileName}</span>}
        </div>

        {hasFile && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            {totalOps > 0 && (
              <span className="bg-amber-500/20 text-amber-400 px-2 py-0.5 rounded-full">
                {totalOps} pending edit{totalOps !== 1 ? 's' : ''}
              </span>
            )}
          </div>
        )}

        <div className="flex items-center gap-2">
          {hasFile && (
            <>
              <button onClick={() => dispatch({ type: 'UNDO' })} disabled={state.undoStack.length === 0} title="Undo" className="tool-btn disabled:opacity-30">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>
              </button>
              <button onClick={() => dispatch({ type: 'REDO' })} disabled={state.redoStack.length === 0} title="Redo" className="tool-btn disabled:opacity-30">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>
              </button>

              {/* Watermark button */}
              <button
                onClick={() => setShowWatermark((v) => !v)}
                className={`tool-btn ${showWatermark ? 'active' : ''}`}
                title="Add watermark"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                </svg>
              </button>

              {/* Pixel-perfect (flatten edited text to image) toggle */}
              <button
                onClick={() => setFlattenText((v) => !v)}
                className={`tool-btn ${flattenText ? 'active' : ''}`}
                title={`Pixel-perfect export: ${flattenText ? 'ON — edited text flattened to image (identical in every viewer, not selectable)' : 'OFF — edited text stays selectable vector'}`}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="3" width="18" height="18" rx="2"/>
                  <circle cx="8.5" cy="8.5" r="1.5"/>
                  <polyline points="21 15 16 10 5 21"/>
                </svg>
              </button>

              <div className="w-px h-6 bg-slate-700 mx-1"/>

              <button onClick={handleReset} className="btn-secondary">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-3.57"/></svg>
                New File
              </button>

              <button onClick={handleExport} disabled={isExporting} className="btn-primary">
                {isExporting ? (
                  <svg className="animate-spin" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                ) : (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                )}
                {isExporting ? 'Saving…' : 'Download PDF'}
              </button>
            </>
          )}
        </div>
      </header>

      {/* Watermark input strip */}
      {hasFile && showWatermark && (
        <div className="flex items-center gap-3 px-4 py-2 bg-amber-900/20 border-b border-amber-800/30">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" strokeWidth="2">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
          </svg>
          <span className="text-xs text-amber-400 font-medium">Watermark text:</span>
          <input
            type="text"
            value={watermarkText}
            onChange={(e) => setWatermarkText(e.target.value)}
            placeholder="e.g. CONFIDENTIAL, DRAFT…"
            className="flex-1 bg-transparent border-b border-amber-700 text-amber-200 text-sm placeholder-amber-900 focus:outline-none focus:border-amber-400 pb-0.5"
          />
          {mergePDFs.length > 0 && (
            <span className="text-xs text-slate-400">{mergePDFs.length} PDF{mergePDFs.length > 1 ? 's' : ''} queued to merge</span>
          )}
        </div>
      )}

      {/* Main area */}
      <div className="flex flex-1 overflow-hidden">
        {/* Page panel */}
        {hasFile && (
          <PagePanel
            pages={loadedPages}
            pageOps={pageOps}
            onDeletePage={handleDeletePage}
            onRotatePage={handleRotatePage}
            onMovePage={handleMovePage}
            onMergePDF={() => mergePDFInputRef.current?.click()}
          />
        )}

        {/* Tool panel */}
        {hasFile && <Toolbar scale={scale} onScaleChange={handleScaleChange} />}

        {/* Canvas */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-auto bg-[#1a1a2e]"
          onClick={() => dispatch({ type: 'SELECT_ELEMENT', payload: null })}
        >
          {!hasFile && !isLoading && <DropZone onFile={handleFileOpen} />}

          {isLoading && pageData.length === 0 && (
            <div className="flex flex-col items-center justify-center h-full gap-4">
              <div className="w-12 h-12 border-4 border-sky-600 border-t-transparent rounded-full animate-spin"/>
              <p className="text-slate-400 text-sm">Loading PDF… {loadProgress}%</p>
            </div>
          )}

          {pageData.length > 0 && (
            <div className="flex flex-col items-center gap-8 py-8 px-8">
              {pageOrder.map((origIdx) => {
                const page = loadedPages[origIdx];
                const pd = pageData[origIdx];
                const op = pageOps[origIdx];
                if (!page || !pd || op?.deleted) return null;
                return (
                  <div key={origIdx} className="fade-in" style={{ transform: `rotate(${op?.rotation ?? 0}deg)` }}>
                    <PDFPage
                      page={page}
                      pageIndex={origIdx}
                      scale={scale}
                      width={pd.width}
                      height={pd.height}
                      textItems={pd.textItems}
                      imageItems={pd.imageItems}
                      paragraphs={pd.paragraphs}
                      fontsVersion={fontsVersion}
                      onImageClick={handleImageReplace}
                    />
                  </div>
                );
              })}
              {isLoading && (
                <div className="flex items-center gap-3 text-slate-400 text-sm">
                  <div className="w-4 h-4 border-2 border-sky-500 border-t-transparent rounded-full animate-spin"/>
                  Loading pages… {loadProgress}%
                </div>
              )}
            </div>
          )}
        </div>

        {/* Edit panel */}
        {hasFile && (
          <EditPanel pages={pageData} onRequestImageReplace={handleImageReplace} />
        )}
      </div>

      {/* Status bar */}
      {hasFile && (
        <div className="h-7 bg-[#0d1b2a] border-t border-slate-800 flex items-center px-4 gap-4 text-xs text-slate-500">
          <span>Tool: <span className="text-slate-300">{state.tool === 'select' ? 'Select' : state.tool === 'editText' ? 'Edit Text' : state.tool === 'editParagraph' ? 'Edit Paragraph' : 'Replace Image'}</span></span>
          <span>·</span>
          <span>V · T · P · I — switch tools</span>
          <span>·</span>
          <span>Ctrl+Z/Y — undo/redo</span>
          {loadedPages.length > 0 && (
            <>
              <span>·</span>
              <span>{loadedPages.length - pageOps.filter(o => o.deleted).length} of {loadedPages.length} pages active</span>
            </>
          )}
          {totalOps > 0 && (
            <>
              <span>·</span>
              <span className="text-amber-400">{totalOps} pending changes</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <EditorProvider>
      <EditorApp />
    </EditorProvider>
  );
}
