import type { TextItemData, ParagraphData, ParagraphLineData } from '../types';

// Leading list markers we recognise: bullets, "1." / "1)", "a." / "a)".
const MARKER_RE = /^\s*([•◦▪‣·●]|\d{1,2}[.)]|[A-Za-z][.)])\s+/;
// A span that is *only* a marker glyph (the marker often sits in its own span).
const MARKER_ONLY_RE = /^\s*([•◦▪‣·●]|\d{1,2}[.)]|[A-Za-z][.)])\s*$/;

export interface GroupOptions {
  scale: number;
  /** Two items are on the same line if their tops differ by < lineTol × fontSize. */
  lineTol?: number;
  /** Lines join into one paragraph while the gap is ≤ paraGap × line height. */
  paraGap?: number;
  /** Relative font-size change that forces a paragraph break (heading vs body). */
  sizeBreak?: number;
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

interface RawLine {
  items: TextItemData[];
  top: number;
  fontSize: number;
}

/** Cluster spans into visual lines by their canvas top position. */
function clusterLines(items: TextItemData[], lineTol: number): RawLine[] {
  const sorted = [...items].sort((a, b) => a.canvasY - b.canvasY || a.canvasX - b.canvasX);
  const lines: RawLine[] = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    const tol = lineTol * (it.fontSize || 10);
    if (last && Math.abs(it.canvasY - last.top) <= tol) {
      last.items.push(it);
      // Track the dominant (largest) font size and a representative top.
      if (it.fontSize > last.fontSize) last.fontSize = it.fontSize;
    } else {
      lines.push({ items: [it], top: it.canvasY, fontSize: it.fontSize || 10 });
    }
  }
  // Order spans within each line left-to-right.
  for (const l of lines) l.items.sort((a, b) => a.canvasX - b.canvasX);
  return lines;
}

/** Join spans of a line into text, inserting spaces across visual gaps. */
function joinLine(items: TextItemData[]): string {
  let out = '';
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (i > 0) {
      const prev = items[i - 1];
      const gap = it.canvasX - (prev.canvasX + prev.canvasWidth);
      const needSpace = gap > 0.25 * (it.fontSize || 10);
      const endsSpace = /\s$/.test(out);
      const startsSpace = /^\s/.test(it.text);
      if (needSpace && !endsSpace && !startsSpace) out += ' ';
    }
    out += it.text;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function buildLineData(line: RawLine, scale: number): ParagraphLineData {
  const items = line.items;
  const text = joinLine(items);
  const minX = Math.min(...items.map((i) => i.canvasX));
  const maxX = Math.max(...items.map((i) => i.canvasX + i.canvasWidth));
  const first = items[0];

  const markerMatch = text.match(MARKER_RE);
  const bulletMarker = markerMatch ? markerMatch[1] : undefined;
  // PDF x where the actual text begins (after the marker), used as the
  // hanging-indent / wrap origin for list items.
  let textIndentPdfX = first.pdfX;
  if (bulletMarker && items.length > 1) {
    // The marker is often its own span (e.g. a lone "•"); the text starts at the
    // first span that isn't just a marker glyph.
    const afterMarker = items.find((it) => it.text.trim() && !MARKER_ONLY_RE.test(it.text));
    if (afterMarker) textIndentPdfX = afterMarker.pdfX;
  }

  return {
    text,
    itemIds: items.map((i) => i.id),
    canvasX: minX,
    canvasY: line.top,
    canvasWidth: maxX - minX,
    pdfX: first.pdfX,
    pdfBaselineY: first.pdfY,
    bulletMarker,
    textIndentPdfX,
  };
}

/**
 * Group a page's text spans into editable paragraphs/list items.
 * A paragraph breaks on a large vertical gap, a font-size change, or the start
 * of a new list marker.
 */
export function groupParagraphs(
  items: TextItemData[],
  pageIndex: number,
  opts: GroupOptions
): ParagraphData[] {
  const { scale, lineTol = 0.5, paraGap = 1.7, sizeBreak = 0.18 } = opts;
  const usable = items.filter((i) => i.text.trim());
  if (usable.length === 0) return [];

  const rawLines = clusterLines(usable, lineTol);
  const lineData = rawLines.map((l) => buildLineData(l, scale));

  // Typical line height (canvas px) for gap comparisons.
  const gaps: number[] = [];
  for (let i = 1; i < rawLines.length; i++) gaps.push(rawLines[i].top - rawLines[i - 1].top);
  const typicalGap = median(gaps.filter((g) => g > 0)) || (rawLines[0]?.fontSize ?? 12) * 1.2;

  const paragraphs: ParagraphData[] = [];
  let current: { lines: ParagraphLineData[]; raw: RawLine[] } | null = null;

  const flush = () => {
    if (!current || current.lines.length === 0) return;
    paragraphs.push(finalizeParagraph(current.lines, current.raw, pageIndex, scale, paragraphs.length));
    current = null;
  };

  for (let i = 0; i < lineData.length; i++) {
    const ld = lineData[i];
    const raw = rawLines[i];
    if (!current) {
      current = { lines: [ld], raw: [raw] };
      continue;
    }
    const prevRaw = current.raw[current.raw.length - 1];
    const vGap = raw.top - prevRaw.top;
    const sizeChanged =
      Math.abs(raw.fontSize - prevRaw.fontSize) / Math.max(raw.fontSize, prevRaw.fontSize) > sizeBreak;
    const newMarker = !!ld.bulletMarker;
    const tooFar = vGap > paraGap * typicalGap;

    if (tooFar || sizeChanged || newMarker) {
      flush();
      current = { lines: [ld], raw: [raw] };
    } else {
      current.lines.push(ld);
      current.raw.push(raw);
    }
  }
  flush();

  return paragraphs;
}

function finalizeParagraph(
  lines: ParagraphLineData[],
  raw: RawLine[],
  pageIndex: number,
  scale: number,
  index: number
): ParagraphData {
  // Dominant span = the one driving font metrics (largest, from the first line).
  const allItems = raw.flatMap((r) => r.items);
  const dominant = allItems.reduce((a, b) => (b.fontSize > a.fontSize ? b : a), allItems[0]);

  const minCanvasX = Math.min(...lines.map((l) => l.canvasX));
  const maxCanvasX = Math.max(...lines.map((l) => l.canvasX + l.canvasWidth));
  const minCanvasY = Math.min(...lines.map((l) => l.canvasY));
  const lineHeightCanvas =
    lines.length > 1 ? (lines[lines.length - 1].canvasY - lines[0].canvasY) / (lines.length - 1) : dominant.fontSize * 1.2;
  const maxCanvasY = minCanvasY + lineHeightCanvas * lines.length;

  const isList = lines.some((l) => !!l.bulletMarker);
  const hasMixedStyles = allItems.some(
    (it) => it.fontWeight !== dominant.fontWeight || it.fontStyle !== dominant.fontStyle
  );

  return {
    id: `p${pageIndex}-para${index}`,
    pageIndex,
    lines,
    text: lines.map((l) => l.text).join('\n'),
    canvasX: minCanvasX,
    canvasY: minCanvasY,
    canvasWidth: maxCanvasX - minCanvasX,
    canvasHeight: maxCanvasY - minCanvasY,
    pdfX: Math.min(...lines.map((l) => l.pdfX)),
    pdfTopBaselineY: lines[0].pdfBaselineY,
    pdfWidth: (maxCanvasX - minCanvasX) / scale,
    lineHeightPdf: lineHeightCanvas / scale,
    fontSize: dominant.fontSize,
    pdfFontSize: dominant.pdfFontSize,
    fontName: dominant.fontName,
    fontRef: dominant.fontRef,
    fontFamily: dominant.fontFamily,
    fontWeight: dominant.fontWeight,
    fontStyle: dominant.fontStyle,
    color: dominant.color,
    bgColor: dominant.bgColor,
    isList,
    hasMixedStyles,
  };
}

export interface WrappedLine {
  /** Text to draw on this physical line (marker included on a list item's first line). */
  text: string;
  /** PDF x at which to start drawing this line. */
  pdfX: number;
}

export interface WrapOptions {
  /** Measures the width (PDF points) of a string at the target font size. */
  measure: (s: string) => number;
  /** Left origin of the paragraph in PDF points. */
  pdfX: number;
  /** Available text width in PDF points. */
  maxWidth: number;
  /** Hanging indent (points) for list-item continuation lines. */
  hangingIndent: number;
}

/**
 * Re-wrap edited paragraph text to the original block width. Each source line
 * (split on "\n") is treated as a logical unit; if it begins with a list marker
 * the marker stays on the first physical line and continuation lines are indented
 * to align under the text (hanging indent) — matching the source document's lists.
 */
export function wrapParagraph(editedText: string, opts: WrapOptions): WrappedLine[] {
  const { measure, pdfX, maxWidth, hangingIndent } = opts;
  const out: WrappedLine[] = [];

  for (const logical of editedText.split('\n')) {
    if (!logical.trim()) {
      out.push({ text: '', pdfX });
      continue;
    }
    const markerMatch = logical.match(MARKER_RE);
    const isList = !!markerMatch;
    const marker = markerMatch ? logical.slice(0, markerMatch[0].length) : '';
    const body = logical.slice(marker.length);
    const words = body.split(/\s+/).filter(Boolean);

    // First physical line carries the marker at pdfX; continuation lines of a
    // list item hang-indent to align under the text.
    const contX = isList ? pdfX + hangingIndent : pdfX;
    let line = '';
    let lineX = pdfX;
    let isFirstPhysical = true;

    const flush = () => {
      out.push({ text: line.replace(/\s+$/, ''), pdfX: lineX });
      line = '';
    };

    for (const w of words) {
      const candidate = line
        ? `${line} ${w}`
        : isFirstPhysical && marker
        ? `${marker}${w}`
        : w;
      const avail = maxWidth - (lineX - pdfX);
      if (measure(candidate) <= avail || !line) {
        line = candidate;
      } else {
        flush();
        isFirstPhysical = false;
        lineX = contX;
        line = w;
      }
    }
    if (line || (isFirstPhysical && marker)) {
      if (!line && marker) line = marker.trim();
      flush();
    }
  }

  return out;
}

export { MARKER_RE };
