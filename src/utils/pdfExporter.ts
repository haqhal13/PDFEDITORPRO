import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { pdfLibFont, mapPdfFont } from './fontMap';
import { wrapParagraph } from './paragraphs';
import { canvasFont } from './embeddedFonts';
import type { Change, TextChange, ImageChange, ParagraphChange } from '../types';
import type { PageOp } from '../components/PagePanel';

// Supersampling factor for text rasterised through a canvas (the fallback path
// for glyphs the original embedded font can't render). Higher = crisper.
const RASTER_SCALE = 4;

interface RasterLine {
  bytes: Uint8Array;
  widthPt: number;
  heightPt: number;
  baselineFromBottomPt: number; // distance from image bottom up to the text baseline
}

/** Render one line of text to a PNG using the browser canvas with the exact same
 *  font string the on-screen editor uses, so a rasterised (missing-glyph) line in
 *  the PDF is pixel-identical to what the user saw. Returns null if unavailable. */
function rasterizeLine(
  text: string,
  fontRef: string,
  cssFamily: string,
  fontStyle: string,
  fontWeight: string,
  ptSize: number,
  colorCss: string
): RasterLine | null {
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const px = ptSize * RASTER_SCALE;
    const font = canvasFont(fontRef, cssFamily, fontStyle, fontWeight, px);
    ctx.font = font;
    const m = ctx.measureText(text);
    const ascent = m.actualBoundingBoxAscent || px * 0.8;
    const descent = m.actualBoundingBoxDescent || px * 0.2;
    const pad = 2;
    const w = Math.max(1, Math.ceil(m.width) + pad * 2);
    const h = Math.ceil(ascent + descent) + pad * 2;
    canvas.width = w;
    canvas.height = h;
    // Re-set after resize (resizing clears the context state).
    ctx.font = font;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = colorCss || 'black';
    const baselineY = ascent + pad;
    ctx.fillText(text, pad, baselineY);

    const dataUrl = canvas.toDataURL('image/png');
    const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    return {
      bytes,
      widthPt: w / RASTER_SCALE,
      heightPt: h / RASTER_SCALE,
      baselineFromBottomPt: (h - baselineY) / RASTER_SCALE,
    };
  } catch {
    return null;
  }
}

type AnyFont = Awaited<ReturnType<PDFDocument['embedFont']>>;
type FontMeta = { fontRef: string; fontFamily: string; fontName: string; fontWeight: string; fontStyle: string; cssFont?: string };
type ChooseFont = (f: FontMeta, text: string) => Promise<{ main: AnyFont; fallback: AnyFont; usedEmbedded: boolean }>;

function cssColorToRgb(cssColor: string): [number, number, number] {
  const m = cssColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (m) {
    return [parseInt(m[1]) / 255, parseInt(m[2]) / 255, parseInt(m[3]) / 255];
  }
  return [0, 0, 0];
}

export interface ExportOptions {
  changes: Map<string, Change>;
  pageOps: PageOp[];
  pageOrder: number[];
  mergePDFs?: ArrayBuffer[];
  watermarkText?: string;
  // Raw embedded font programs keyed by pdf.js font id (TextItemData.fontRef),
  // used to re-embed the exact original font for edited text.
  embeddedFonts?: Record<string, Uint8Array>;
  // When true, ALL edited text is rasterised to a hi-DPI image instead of drawn
  // as vector. The download then renders byte-identically in every PDF viewer
  // (matching the on-screen editor exactly), at the cost of edited text no longer
  // being selectable/searchable. Default false (selectable vector text).
  flattenText?: boolean;
}

export async function exportPDF(
  originalBytes: ArrayBuffer,
  options: ExportOptions
): Promise<Uint8Array> {
  const { changes, pageOps, pageOrder, mergePDFs = [], watermarkText, embeddedFonts = {}, flattenText = false } = options;

  // Load original
  const srcDoc = await PDFDocument.load(originalBytes);
  srcDoc.registerFontkit(fontkit);

  // Standard-font cache (fallback path)
  const standardFonts: Record<string, ReturnType<typeof srcDoc.embedStandardFont>> = {};
  const getFont = async (fontKey: string) => {
    if (!standardFonts[fontKey]) {
      const sf = StandardFonts[fontKey as keyof typeof StandardFonts];
      standardFonts[fontKey] = srcDoc.embedStandardFont(sf || StandardFonts.Helvetica);
    }
    return standardFonts[fontKey];
  };

  // Embedded-font cache: re-embed the exact original font program once per ref.
  // Returns null (not throws) when a font can't be embedded so callers fall back.
  const embeddedCache: Record<string, Awaited<ReturnType<typeof srcDoc.embedFont>> | null> = {};
  const getEmbeddedFont = async (fontRef: string) => {
    if (!fontRef || !embeddedFonts[fontRef]) return null;
    if (!(fontRef in embeddedCache)) {
      try {
        embeddedCache[fontRef] = await srcDoc.embedFont(embeddedFonts[fontRef], { subset: false });
      } catch (e) {
        console.warn('Could not embed original font, falling back to standard:', e);
        embeddedCache[fontRef] = null;
      }
    }
    return embeddedCache[fontRef];
  };

  // The embedded font program is usually a *subset* (only glyphs the original
  // document used). Newly typed characters aren't in it and render blank/white.
  // Use fontkit to check glyph coverage and fall back when any char is missing.
  const coverageCache: Record<string, { hasGlyphForCodePoint?: (cp: number) => boolean } | null> = {};
  const getCoverageFont = (fontRef: string) => {
    if (!fontRef || !embeddedFonts[fontRef]) return null;
    if (!(fontRef in coverageCache)) {
      try {
        coverageCache[fontRef] = (fontkit as unknown as { create: (b: Uint8Array) => unknown })
          .create(embeddedFonts[fontRef]) as { hasGlyphForCodePoint?: (cp: number) => boolean };
      } catch {
        coverageCache[fontRef] = null;
      }
    }
    return coverageCache[fontRef];
  };
  // true = covers all glyphs, false = missing some, null = can't determine.
  const embeddedCovers = (fontRef: string, text: string): boolean | null => {
    const f = getCoverageFont(fontRef);
    if (!f || typeof f.hasGlyphForCodePoint !== 'function') return null;
    for (const ch of text) {
      if (ch === '\n') continue; // line separator, never drawn
      // NB: do NOT skip spaces — many subset fonts lack a space glyph. pdf-lib
      // then draws tofu for it, while the browser canvas silently falls back to
      // the next family. Treating that as "not covered" routes the line to the
      // rasteriser, keeping screen and PDF identical.
      const cp = ch.codePointAt(0);
      if (cp != null && !f.hasGlyphForCodePoint(cp)) return false;
    }
    return true;
  };

  // Resolves the font for given text: the exact embedded font when it can render
  // every character, otherwise a standard font (so nothing comes out blank).
  const chooseFont = async (
    f: { fontRef: string; fontFamily: string; fontName: string; fontWeight: string; fontStyle: string; cssFont?: string },
    text: string
  ) => {
    const fallback = await getFont(
      pdfLibFont({
        family: f.fontFamily || mapPdfFont(f.fontName).family,
        weight: f.fontWeight,
        style: f.fontStyle,
        cssFont: f.cssFont || '',
      })
    );
    let main = fallback;
    let usedEmbedded = false;
    if (embeddedCovers(f.fontRef, text) !== false) {
      const embedded = await getEmbeddedFont(f.fontRef);
      if (embedded) {
        main = embedded;
        usedEmbedded = true;
      }
    }
    return { main, fallback, usedEmbedded };
  };

  // Pre-compute push-down offsets for paragraph edits: when an edited paragraph
  // grows, paragraphs lower on the same page shift down by the accumulated delta.
  // (Only editor-managed paragraphs move — untouched native content can't be
  // re-laid-out by an overlay editor.)
  const paragraphChanges = [...changes.values()].filter(
    (c): c is ParagraphChange => c.type === 'paragraph'
  );
  const paraOffset = new Map<string, number>();
  const byPage = new Map<number, ParagraphChange[]>();
  for (const pc of paragraphChanges) {
    const arr = byPage.get(pc.pageIndex) || [];
    arr.push(pc);
    byPage.set(pc.pageIndex, arr);
  }
  for (const [, arr] of byPage) {
    // Top of page first (higher PDF y = nearer the top).
    arr.sort((a, b) => b.paragraph.pdfTopBaselineY - a.paragraph.pdfTopBaselineY);
    let cumulative = 0;
    for (const pc of arr) {
      paraOffset.set(pc.elementId, cumulative);
      const { main: font, fallback } = await chooseFont(pc.paragraph, pc.newText);
      const ptSize = Math.max(4, pc.paragraph.pdfFontSize || pc.paragraph.fontSize);
      const lineHeight = pc.paragraph.lineHeightPdf || ptSize * 1.2;
      const measure = (s: string) => safeWidth(font, fallback, s, ptSize);
      const wrapped = wrapParagraph(pc.newText, {
        measure,
        pdfX: pc.paragraph.pdfX,
        maxWidth: pc.paragraph.pdfWidth,
        hangingIndent: estimateHangingIndent(pc.paragraph),
      });
      const origLines = pc.paragraph.lines.length;
      cumulative += Math.max(0, (wrapped.length - origLines) * lineHeight);
    }
  }

  // Two passes: lay down ALL whiteout rectangles first, then draw ALL content on
  // top. Doing clear+draw per change (as before) lets a later change's widened
  // whiteout paint over an earlier change's text — e.g. expand one text box and
  // move an adjacent one, and the neighbour comes out white. Matches the on-screen
  // patch-canvas render order in PDFPage.tsx.
  for (const phase of ['clear', 'draw'] as const) {
    for (const change of changes.values()) {
      if (change.type === 'text') {
        await applyTextChange(srcDoc, change as TextChange, chooseFont, phase, flattenText);
      } else if (change.type === 'paragraph') {
        await applyParagraphChange(srcDoc, change, chooseFont, paraOffset.get(change.elementId) || 0, phase, flattenText);
      } else {
        await applyImageChange(srcDoc, change as ImageChange, phase);
      }
    }
  }

  // Build output document with page order / deletions / rotations
  const outDoc = await PDFDocument.create();
  outDoc.registerFontkit(fontkit);

  // Active pages in new order
  const activePagesInOrder = pageOrder.filter((i) => !pageOps[i]?.deleted);

  const copiedPages = await outDoc.copyPages(srcDoc, activePagesInOrder);
  for (let i = 0; i < activePagesInOrder.length; i++) {
    const origIdx = activePagesInOrder[i];
    const p = copiedPages[i];
    const rotation = pageOps[origIdx]?.rotation ?? 0;
    if (rotation !== 0) p.setRotation(degrees(rotation));
    outDoc.addPage(p);
  }

  // Apply watermark if set
  if (watermarkText) {
    const wmFont = outDoc.embedStandardFont(StandardFonts.HelveticaBold);
    for (const page of outDoc.getPages()) {
      const { width, height } = page.getSize();
      page.drawText(watermarkText, {
        x: width / 2 - (watermarkText.length * 18) / 2,
        y: height / 2,
        font: wmFont,
        size: 48,
        color: rgb(0.8, 0.1, 0.1),
        opacity: 0.15,
        rotate: degrees(45),
      });
    }
  }

  // Merge additional PDFs
  for (const extraBytes of mergePDFs) {
    try {
      const extraDoc = await PDFDocument.load(extraBytes);
      const pageIndices = extraDoc.getPageIndices();
      const extraPages = await outDoc.copyPages(extraDoc, pageIndices);
      extraPages.forEach((p) => outDoc.addPage(p));
    } catch (e) {
      console.warn('Failed to merge PDF:', e);
    }
  }

  return outDoc.save();
}

async function applyTextChange(
  pdfDoc: PDFDocument,
  change: TextChange,
  chooseFont: ChooseFont,
  phase: 'clear' | 'draw',
  flattenText: boolean
) {
  const page = pdfDoc.getPages()[change.pageIndex];
  if (!page) return;
  const item = change.item;

  // Resolve fonts first so we can measure the new text and clear exactly the
  // area it needs (a longer replacement must get clean background, not collide
  // with the original neighbouring text on the same line). chooseFont uses the
  // embedded font only when it can render every character (else nothing blanks).
  const { main: font, fallback: fallbackFont, usedEmbedded } = await chooseFont(item, change.newText);

  const ptSize = Math.max(4, item.pdfFontSize || item.pdfHeight * 0.85);
  const lineHeight = ptSize * 1.15;
  const lines = change.newText.split('\n');

  if (phase === 'clear') {
    // Widest new line drives how far right we must clear.
    const newWidth = lines.reduce(
      (m, ln) => Math.max(m, safeWidth(font, fallbackFont, ln, ptSize)),
      0
    );
    const extraLines = Math.max(0, lines.length - 1);
    const lh = (item.pdfFontSize || item.pdfHeight) * 1.15;
    // item.pdfY is the text baseline. Cover from above the ascenders down past
    // the descenders (tails of g/q/p/y/@) plus a margin — otherwise the original
    // glyphs' descenders peek out below the replacement in the exported PDF.
    const padX = Math.max(1.5, ptSize * 0.12);
    const padBot = Math.max(3, ptSize * 0.35);
    const topY = item.pdfY + item.pdfHeight + 2;            // above ascenders
    const bottomY = item.pdfY - padBot - extraLines * lh;   // below descenders
    const [br, bg, bb] = cssColorToRgb(item.bgColor || 'rgb(255,255,255)');
    page.drawRectangle({
      x: item.pdfX - padX,
      y: bottomY,
      width: Math.max(item.pdfWidth, newWidth) + padX * 2,
      height: topY - bottomY,
      color: rgb(br, bg, bb),
      borderWidth: 0,
    });
    return;
  }

  if (!change.newText.trim()) return;

  const offX = change.offsetXPdf || 0;
  const offY = change.offsetYPdf || 0;
  const [r, g, b] = cssColorToRgb(item.color);
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (!line) continue;
    const baselineY = item.pdfY + offY - idx * lineHeight;
    // Rasterise when the embedded font can't render the text (so we match the
    // canvas's fallback) or when flatten mode forces every edit to an image.
    if (flattenText || !usedEmbedded) {
      const ras = rasterizeLine(line, item.fontRef, item.fontFamily, item.fontStyle, item.fontWeight, ptSize, item.color);
      if (ras) {
        const png = await pdfDoc.embedPng(ras.bytes);
        page.drawImage(png, {
          x: item.pdfX + offX,
          y: baselineY - ras.baselineFromBottomPt,
          width: ras.widthPt,
          height: ras.heightPt,
        });
        continue;
      }
    }
    // No maxWidth: keep each line as one line (the Paragraph tool handles wrap).
    const opts = { x: item.pdfX + offX, y: baselineY, size: ptSize, color: rgb(r, g, b) };
    try {
      page.drawText(line, { ...opts, font });
    } catch {
      // Embedded subset is missing a glyph for this text — use the standard font.
      page.drawText(line, { ...opts, font: fallbackFont });
    }
  }
}

/** Measure text width, falling back to the standard font if the embedded font
 *  can't encode a character (custom subsets throw on missing glyphs). */
function safeWidth(font: AnyFont, fallback: AnyFont, s: string, size: number): number {
  try {
    return font.widthOfTextAtSize(s, size);
  } catch {
    try {
      return fallback.widthOfTextAtSize(s, size);
    } catch {
      return s.length * size * 0.5;
    }
  }
}

/** Hanging indent (points) for list continuation lines = gap between the marker
 *  origin and where the text begins on the source paragraph's first line. */
function estimateHangingIndent(para: ParagraphChange['paragraph']): number {
  const first = para.lines[0];
  if (first && first.bulletMarker) {
    const indent = first.textIndentPdfX - para.pdfX;
    if (indent > 0) return indent;
  }
  return para.pdfFontSize ? para.pdfFontSize * 1.4 : 14;
}

async function applyParagraphChange(
  pdfDoc: PDFDocument,
  change: ParagraphChange,
  chooseFont: ChooseFont,
  yOffset: number,
  phase: 'clear' | 'draw',
  flattenText: boolean
) {
  const page = pdfDoc.getPages()[change.pageIndex];
  if (!page) return;
  const para = change.paragraph;

  const { main: font, fallback, usedEmbedded } = await chooseFont(para, change.newText);
  const ptSize = Math.max(4, para.pdfFontSize || para.fontSize);
  const lineHeight = para.lineHeightPdf || ptSize * 1.2;
  const [r, g, b] = cssColorToRgb(para.color);

  const measure = (s: string) => safeWidth(font, fallback, s, ptSize);
  const wrapped = wrapParagraph(change.newText, {
    measure,
    pdfX: para.pdfX,
    maxWidth: para.pdfWidth,
    hangingIndent: estimateHangingIndent(para),
  });

  if (phase === 'clear') {
    const drawCount = Math.max(wrapped.length, para.lines.length);
    // White out the original block plus any region the reflowed/shifted text now
    // occupies, so no original glyphs show through underneath.
    const topY = para.pdfTopBaselineY + ptSize * 0.9;
    const bottomY = para.pdfTopBaselineY - yOffset - (drawCount - 1) * lineHeight - ptSize * 0.4;
    const [pbr, pbg, pbb] = cssColorToRgb(para.bgColor || 'rgb(255,255,255)');
    page.drawRectangle({
      x: para.pdfX - 2,
      y: bottomY,
      width: para.pdfWidth + 6,
      height: topY - bottomY,
      color: rgb(pbr, pbg, pbb),
      borderWidth: 0,
    });
    return;
  }

  if (!change.newText.trim()) return;

  const offX = change.offsetXPdf || 0;
  const offY = change.offsetYPdf || 0;
  for (let idx = 0; idx < wrapped.length; idx++) {
    const wl = wrapped[idx];
    if (!wl.text) continue;
    const baselineY = para.pdfTopBaselineY + offY - yOffset - idx * lineHeight;
    if (flattenText || !usedEmbedded) {
      const ras = rasterizeLine(wl.text, para.fontRef, para.fontFamily, para.fontStyle, para.fontWeight, ptSize, para.color);
      if (ras) {
        const png = await pdfDoc.embedPng(ras.bytes);
        page.drawImage(png, {
          x: wl.pdfX + offX,
          y: baselineY - ras.baselineFromBottomPt,
          width: ras.widthPt,
          height: ras.heightPt,
        });
        continue;
      }
    }
    const opts = { x: wl.pdfX + offX, y: baselineY, size: ptSize, color: rgb(r, g, b) };
    try {
      page.drawText(wl.text, { ...opts, font });
    } catch {
      page.drawText(wl.text, { ...opts, font: fallback });
    }
  }
}

async function applyImageChange(
  pdfDoc: PDFDocument,
  change: ImageChange,
  phase: 'clear' | 'draw'
) {
  const page = pdfDoc.getPages()[change.pageIndex];
  if (!page) return;
  const item = change.item;

  if (phase === 'clear') {
    page.drawRectangle({
      x: item.pdfX,
      y: item.pdfY,
      width: item.pdfWidth,
      height: item.pdfHeight,
      color: rgb(1, 1, 1),
      borderWidth: 0,
    });
    return;
  }

  let embeddedImage;
  if (change.newImageType === 'png') {
    embeddedImage = await pdfDoc.embedPng(change.newImageBytes);
  } else {
    embeddedImage = await pdfDoc.embedJpg(change.newImageBytes);
  }

  page.drawImage(embeddedImage, {
    x: item.pdfX + (change.offsetXPdf || 0),
    y: item.pdfY + (change.offsetYPdf || 0),
    width: item.pdfWidth,
    height: item.pdfHeight,
  });
}

export function downloadPDF(bytes: Uint8Array, filename = 'edited.pdf') {
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadPageAsImage(
  canvas: HTMLCanvasElement,
  pageNum: number,
  format: 'png' | 'jpg' = 'png'
) {
  const url = canvas.toDataURL(format === 'jpg' ? 'image/jpeg' : 'image/png', 0.95);
  const a = document.createElement('a');
  a.href = url;
  a.download = `page-${pageNum}.${format}`;
  a.click();
}
