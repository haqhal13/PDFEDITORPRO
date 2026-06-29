import * as pdfjsLib from 'pdfjs-dist';
import type { PDFPageProxy, TextItem } from 'pdfjs-dist/types/src/display/api';
import { mapPdfFont, weightFromFontName } from './fontMap';
import { groupParagraphs } from './paragraphs';
import type { TextItemData, ImageItemData, PageData } from '../types';

// Configure worker via CDN
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js`;

export async function loadPDF(buffer: ArrayBuffer): Promise<pdfjsLib.PDFDocumentProxy> {
  const copy = buffer.slice(0);
  // fontExtraProperties exposes the embedded font program bytes (font.data) so
  // we can re-embed the *exact* original font on export — making edited text
  // indistinguishable from the surrounding original text.
  return pdfjsLib.getDocument({
    data: new Uint8Array(copy),
    fontExtraProperties: true,
  }).promise;
}

function multiplyMatrix(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/**
 * Derive a glyph's ink colour from the rendered page pixels. Pixels are weighted
 * by how far they are from white, so the solid core of the glyph dominates over
 * anti-aliased edges — yielding the true colour (black, gray, link-blue, …).
 */
function sampleInkColor(
  img: ImageData,
  x: number,
  y: number,
  w: number,
  h: number
): string | null {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.width, Math.ceil(x + w));
  const y1 = Math.min(img.height, Math.ceil(y + h));
  if (x1 <= x0 || y1 <= y0) return null;

  const d = img.data;
  // Pass 1: find the strongest ink (max distance from white).
  let maxDist = 0;
  for (let py = y0; py < y1; py++) {
    let i = (py * img.width + x0) * 4;
    for (let px = x0; px < x1; px++, i += 4) {
      if (d[i + 3] < 128) continue;
      const dist = (255 - d[i]) + (255 - d[i + 1]) + (255 - d[i + 2]);
      if (dist > maxDist) maxDist = dist;
    }
  }
  if (maxDist < 60) return null; // no real ink in this region

  // Pass 2: average only the solid-core pixels (≥70% of peak ink), which
  // excludes anti-aliased edges that would otherwise wash the colour toward white.
  const thresh = maxDist * 0.7;
  let rs = 0, gs = 0, bs = 0, n = 0;
  for (let py = y0; py < y1; py++) {
    let i = (py * img.width + x0) * 4;
    for (let px = x0; px < x1; px++, i += 4) {
      if (d[i + 3] < 128) continue;
      const dist = (255 - d[i]) + (255 - d[i + 1]) + (255 - d[i + 2]);
      if (dist < thresh) continue;
      rs += d[i]; gs += d[i + 1]; bs += d[i + 2]; n++;
    }
  }
  if (n < 1) return null;
  return `rgb(${Math.round(rs / n)},${Math.round(gs / n)},${Math.round(bs / n)})`;
}

/**
 * Sample the background colour behind a glyph: the average of the brightest
 * pixels in the region (the page beneath the ink), so whiteouts blend into
 * non-white backgrounds instead of leaving a white patch.
 */
function sampleBgColor(
  img: ImageData,
  x: number,
  y: number,
  w: number,
  h: number
): string {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.width, Math.ceil(x + w));
  const y1 = Math.min(img.height, Math.ceil(y + h));
  if (x1 <= x0 || y1 <= y0) return 'rgb(255,255,255)';

  const d = img.data;
  const lum = (i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  let maxLum = 0;
  for (let py = y0; py < y1; py++) {
    let i = (py * img.width + x0) * 4;
    for (let px = x0; px < x1; px++, i += 4) {
      if (d[i + 3] < 128) continue;
      const l = lum(i);
      if (l > maxLum) maxLum = l;
    }
  }
  let rs = 0, gs = 0, bs = 0, n = 0;
  for (let py = y0; py < y1; py++) {
    let i = (py * img.width + x0) * 4;
    for (let px = x0; px < x1; px++, i += 4) {
      if (d[i + 3] < 128) continue;
      if (lum(i) < maxLum - 8) continue; // keep only the brightest (background) pixels
      rs += d[i]; gs += d[i + 1]; bs += d[i + 2]; n++;
    }
  }
  if (n < 1) return 'rgb(255,255,255)';
  return `rgb(${Math.round(rs / n)},${Math.round(gs / n)},${Math.round(bs / n)})`;
}

export async function renderPageToCanvas(
  page: PDFPageProxy,
  canvas: HTMLCanvasElement,
  scale: number
): Promise<void> {
  const viewport = page.getViewport({ scale });
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx as CanvasRenderingContext2D, viewport }).promise;
}

export interface EmbeddedFont {
  name: string;
  data: Uint8Array;
}

export async function extractPageData(
  page: PDFPageProxy,
  scale: number,
  pageIndex: number,
  fontStore?: Map<string, EmbeddedFont>
): Promise<PageData> {
  const viewport = page.getViewport({ scale });
  const pageWidth = viewport.width / scale;   // PDF points
  const pageHeight = viewport.height / scale; // PDF points

  // Render the page to an offscreen canvas so we can sample the *actual* ink
  // colour of each glyph (the text layer reports no real colour). This is what
  // lets edited gray/blue/coloured text keep its original colour.
  let pageImage: ImageData | null = null;
  try {
    const off = document.createElement('canvas');
    off.width = Math.ceil(viewport.width);
    off.height = Math.ceil(viewport.height);
    const offCtx = off.getContext('2d', { willReadFrequently: true });
    if (offCtx) {
      await page.render({ canvasContext: offCtx as CanvasRenderingContext2D, viewport }).promise;
      pageImage = offCtx.getImageData(0, 0, off.width, off.height);
    }
  } catch {
    // sampling unavailable — fall back to text-layer colour
  }

  // ---- Text Items ----
  const textContent = await page.getTextContent();
  const textItems: TextItemData[] = [];

  // Render text layer into a hidden div to capture CSS font info
  const helperDiv = document.createElement('div');
  helperDiv.style.cssText = 'position:absolute;top:-9999px;left:-9999px;pointer-events:none;visibility:hidden;';
  helperDiv.className = 'pdf-text-layer';
  document.body.appendChild(helperDiv);

  const textDivs: HTMLElement[] = [];
  try {
    await pdfjsLib.renderTextLayer({
      textContentSource: textContent,
      container: helperDiv,
      viewport,
      textDivs,
    }).promise;
  } catch {
    // ignore render errors
  }

  (textContent.items as TextItem[]).forEach((item, i) => {
    if (!item.str.trim()) return;

    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    // tx[4], tx[5] = canvas position of text baseline
    const fontSize = Math.sqrt(tx[0] * tx[0] + tx[1] * tx[1]);
    // True PDF font size in points comes straight from the unscaled text matrix
    const pdfFontSize = Math.sqrt(item.transform[0] ** 2 + item.transform[1] ** 2);
    const canvasX = tx[4];
    const canvasY = tx[5] - fontSize; // top of glyph box
    const canvasWidth = item.width * scale;
    const canvasHeight = fontSize * 1.2;

    // PDF coordinates (bottom-left origin)
    const pdfX = item.transform[4];
    const pdfY = item.transform[5];
    const pdfWidth = item.width;
    const pdfHeight = item.height || fontSize / scale;

    // Resolve the real PDF font name. item.fontName is an internal id
    // (e.g. "g_d0_f1"); the actual name (e.g. "Helvetica-Bold") lives on the
    // loaded font object in commonObjs and is what we need for style matching.
    let pdfFontName = item.fontName || '';
    try {
      if (page.commonObjs.has(item.fontName)) {
        const fontObj = page.commonObjs.get(item.fontName) as { name?: string };
        if (fontObj?.name) pdfFontName = fontObj.name;
      }
    } catch {
      // fall back to the internal id
    }

    // Map the resolved name to a family/weight/style.
    const mappedFont = mapPdfFont(pdfFontName);
    let cssFamily = mappedFont.family;
    let fontWeight = mappedFont.weight;
    let fontStyle = mappedFont.style;
    let color = 'rgb(0,0,0)';

    // Prefer the rendered text-layer computed style when available — it
    // reflects the real embedded font more accurately than name heuristics.
    if (textDivs[i]) {
      const cs = window.getComputedStyle(textDivs[i]);
      if (cs.fontFamily) cssFamily = cs.fontFamily;
      if (cs.fontWeight && cs.fontWeight !== '400') fontWeight = cs.fontWeight;
      if (cs.fontStyle && cs.fontStyle !== 'normal') fontStyle = cs.fontStyle;
      if (cs.color && cs.color !== 'rgba(0, 0, 0, 0)') color = cs.color;
    }

    // Most accurate colour source: sample the actual rendered glyph pixels.
    let bgColor = 'rgb(255,255,255)';
    if (pageImage) {
      const sampled = sampleInkColor(pageImage, canvasX, canvasY, canvasWidth, canvasHeight);
      if (sampled) color = sampled;
      bgColor = sampleBgColor(pageImage, canvasX, canvasY, canvasWidth, canvasHeight);
    }

    // The resolved name may carry bold/italic the computed style missed
    // (common with subset fonts). Let an explicit name win.
    if (/bold|black|heavy|semibold|[^a-z]700/i.test(pdfFontName)) fontWeight = '700';
    if (/italic|oblique/i.test(pdfFontName)) fontStyle = 'italic';

    textItems.push({
      id: `p${pageIndex}-t${i}`,
      text: item.str,
      canvasX,
      canvasY,
      canvasWidth,
      canvasHeight,
      pdfX,
      pdfY,
      pdfWidth,
      pdfHeight,
      fontSize,
      pdfFontSize,
      fontName: pdfFontName,
      fontRef: item.fontName || '',
      fontFamily: cssFamily,
      cssFont: `${fontStyle} ${fontWeight} ${fontSize}px ${cssFamily}`,
      fontWeight,
      fontStyle,
      transform: item.transform,
      color,
      bgColor,
    });
  });

  document.body.removeChild(helperDiv);

  // ---- Image Items ----
  const imageItems: ImageItemData[] = [];
  try {
    const opList = await page.getOperatorList();
    const OPS = pdfjsLib.OPS;

    const matrixStack: number[][] = [[1, 0, 0, 1, 0, 0]];
    const vt = viewport.transform; // [scale, 0, 0, -scale, 0, pageH*scale]

    let imgIdx = 0;
    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i] as unknown[];

      if (fn === OPS.save) {
        matrixStack.push([...matrixStack[matrixStack.length - 1]]);
      } else if (fn === OPS.restore) {
        if (matrixStack.length > 1) matrixStack.pop();
      } else if (fn === OPS.transform) {
        const [a, b, c, d, e, f] = args as number[];
        matrixStack[matrixStack.length - 1] = multiplyMatrix(
          matrixStack[matrixStack.length - 1],
          [a, b, c, d, e, f]
        );
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintImageXObjectRepeat ||
        fn === OPS.paintInlineImageXObject
      ) {
        const m = matrixStack[matrixStack.length - 1];
        const xObjName = (args[0] as string) || `img${imgIdx}`;

        // Four corners of unit square through CTM
        const corners = [
          [m[0] * 0 + m[2] * 0 + m[4], m[1] * 0 + m[3] * 0 + m[5]],
          [m[0] * 1 + m[2] * 0 + m[4], m[1] * 1 + m[3] * 0 + m[5]],
          [m[0] * 0 + m[2] * 1 + m[4], m[1] * 0 + m[3] * 1 + m[5]],
          [m[0] * 1 + m[2] * 1 + m[4], m[1] * 1 + m[3] * 1 + m[5]],
        ];

        // Transform to canvas space
        const canvasPts = corners.map(([px, py]) => [
          vt[0] * px + vt[2] * py + vt[4],
          vt[1] * px + vt[3] * py + vt[5],
        ]);

        const xs = canvasPts.map((p) => p[0]);
        const ys = canvasPts.map((p) => p[1]);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        const maxX = Math.max(...xs);
        const maxY = Math.max(...ys);

        const cW = maxX - minX;
        const cH = maxY - minY;

        if (cW < 4 || cH < 4) { imgIdx++; continue; } // skip tiny images

        // PDF coordinates
        const pdfX = minX / scale;
        const pdfY = pageHeight - maxY / scale;
        const pdfWidth = cW / scale;
        const pdfHeight = cH / scale;

        imageItems.push({
          id: `p${pageIndex}-img${imgIdx}`,
          xObjectName: xObjName,
          canvasX: minX,
          canvasY: minY,
          canvasWidth: cW,
          canvasHeight: cH,
          pdfX,
          pdfY,
          pdfWidth,
          pdfHeight,
        });
        imgIdx++;
      }
    }
  } catch (e) {
    console.warn('Image extraction error:', e);
  }

  // ---- Resolve real font names + collect embedded font programs ----
  // getOperatorList (awaited above) resolves the page's common objects, so the
  // real font name (e.g. "Helvetica-Bold") and the raw font bytes (thanks to
  // fontExtraProperties) are now available. The text loop above only had the
  // internal id (e.g. "g_d0_f1"), so backfill both here.
  const resolvedNames = new Map<string, string>();
  for (const ti of textItems) {
    const ref = ti.fontRef;
    if (!ref) continue;
    try {
      if (page.commonObjs.has(ref)) {
        const fontObj = page.commonObjs.get(ref) as { name?: string; data?: Uint8Array };
        if (fontObj?.name) resolvedNames.set(ref, fontObj.name);
        if (fontStore && !fontStore.has(ref) && fontObj?.data && fontObj.data.length > 0) {
          fontStore.set(ref, { name: fontObj.name || ref, data: fontObj.data });
        }
      }
    } catch {
      // font program not available — exporter falls back to a standard font
    }
  }
  for (const ti of textItems) {
    const real = resolvedNames.get(ti.fontRef);
    if (!real) continue;
    ti.fontName = real;
    // Resolve a real, installed CSS font stack from the true font name. The
    // text-layer computed style often reports pdf.js's internal font id (e.g.
    // "g_d0_f1"), which can't render characters the embedded subset lacks — so
    // newly typed glyphs would fall back to a generic/serif default that doesn't
    // match the document. mapPdfFont(real) gives e.g. Helvetica Neue / SF Pro.
    const remapped = mapPdfFont(real);
    ti.fontFamily = remapped.family;
    // Weight from the true name — including variable-font wght axes (e.g. iOS
    // ".SFUI ...wght2BC0000" = 700). The literal "Regular"/"Bold" word lies for
    // variable fonts, which made bold edits fall back to a regular CSS weight and
    // look inconsistent (embedded glyphs bold, newly-typed glyphs regular).
    const w = weightFromFontName(real);
    if (w) ti.fontWeight = w;
    else if (/bold|black|heavy|semibold/i.test(real)) ti.fontWeight = '700';
    if (/italic|oblique/i.test(real)) ti.fontStyle = 'italic';
    ti.cssFont = `${ti.fontStyle} ${ti.fontWeight} ${ti.fontSize}px ${ti.fontFamily}`;
  }

  // ---- Group spans into editable paragraphs / list items ----
  const paragraphs = groupParagraphs(textItems, pageIndex, { scale });

  return {
    pageNumber: page.pageNumber,
    width: viewport.width,
    height: viewport.height,
    textItems,
    imageItems,
    paragraphs,
  };
}
