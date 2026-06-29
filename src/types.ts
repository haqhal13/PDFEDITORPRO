export interface TextItemData {
  id: string;
  text: string;
  // Canvas-space coordinates (pixels at current scale)
  canvasX: number;
  canvasY: number;
  canvasWidth: number;
  canvasHeight: number;
  // PDF-space coordinates (points, bottom-left origin)
  pdfX: number;
  pdfY: number;
  pdfWidth: number;
  pdfHeight: number;
  // Font
  fontSize: number;       // canvas-space size in px (= pdfFontSize * scale)
  pdfFontSize: number;    // true PDF font size in points, from the text matrix
  fontName: string;
  fontRef: string;        // pdf.js internal font id, key into the embedded-font store
  fontFamily: string;     // resolved CSS font-family stack
  cssFont: string;
  fontWeight: string;
  fontStyle: string;
  // Transform matrix from PDF.js (used for exact span positioning)
  transform: number[];
  // Color (CSS string like "rgb(0,0,0)")
  color: string;
  // Sampled background color behind the glyph (for blending the whiteout)
  bgColor: string;
}

export interface ImageItemData {
  id: string;
  xObjectName: string;
  // Canvas-space coordinates
  canvasX: number;
  canvasY: number;
  canvasWidth: number;
  canvasHeight: number;
  // PDF-space coordinates
  pdfX: number;
  pdfY: number;
  pdfWidth: number;
  pdfHeight: number;
}

export interface ParagraphLineData {
  text: string;
  itemIds: string[];
  canvasX: number;
  canvasY: number;
  canvasWidth: number;
  pdfX: number;            // left edge of the line (marker for list items)
  pdfBaselineY: number;    // baseline of this line in PDF points
  bulletMarker?: string;   // e.g. "•", "1.", "a)" if this line starts a list item
  textIndentPdfX: number;  // PDF x where the text (after any marker) starts
}

export interface ParagraphData {
  id: string;
  pageIndex: number;
  lines: ParagraphLineData[];
  text: string;            // editable text: lines joined with "\n"
  // Canvas-space bounding box
  canvasX: number;
  canvasY: number;
  canvasWidth: number;
  canvasHeight: number;
  // PDF-space
  pdfX: number;
  pdfTopBaselineY: number; // baseline of the first line (PDF points)
  pdfWidth: number;
  lineHeightPdf: number;
  // Shared font info (taken from the dominant span)
  fontSize: number;
  pdfFontSize: number;
  fontName: string;
  fontRef: string;
  fontFamily: string;
  fontWeight: string;
  fontStyle: string;
  color: string;
  bgColor: string;
  isList: boolean;
  // True when the block mixes weights/styles (e.g. inline bold) that whole-block
  // reflow would flatten — the UI steers such edits to the per-span Text tool.
  hasMixedStyles: boolean;
}

export interface TextChange {
  type: 'text';
  elementId: string;
  pageIndex: number;
  originalText: string;
  newText: string;
  item: TextItemData;
  // Drag offset in PDF points (+x right, +y up). Element is redrawn here.
  offsetXPdf?: number;
  offsetYPdf?: number;
}

export interface ParagraphChange {
  type: 'paragraph';
  elementId: string;
  pageIndex: number;
  originalText: string;
  newText: string;
  paragraph: ParagraphData;
  offsetXPdf?: number;
  offsetYPdf?: number;
}

export interface ImageChange {
  type: 'image';
  elementId: string;
  pageIndex: number;
  item: ImageItemData;
  newImageBytes: Uint8Array;
  newImageType: 'jpg' | 'png';
  previewUrl: string;
  offsetXPdf?: number;
  offsetYPdf?: number;
}

export type Change = TextChange | ImageChange | ParagraphChange;

export type Tool = 'select' | 'editText' | 'editParagraph' | 'replaceImage';

export interface SelectedElement {
  pageIndex: number;
  elementId: string;
  type: 'text' | 'image' | 'paragraph';
}

export interface PageData {
  pageNumber: number;
  width: number;
  height: number;
  textItems: TextItemData[];
  imageItems: ImageItemData[];
  paragraphs: ParagraphData[];
}
