# PDF Editor Pro — AI Developer Guide

A browser-based PDF editor built with React 18 + TypeScript + Vite. Uses PDF.js (v3.11.174) for rendering/text extraction and pdf-lib (v1.17.1) for PDF manipulation and export.

## Stack

| Layer | Library | Purpose |
|-------|---------|---------|
| Rendering | pdfjs-dist@3.11.174 | Render pages to canvas, extract text/image positions |
| Editing | pdf-lib@1.17.1 | Modify PDFs: text overlay, image replacement, page ops |
| Fonts | @pdf-lib/fontkit | Font embedding support for pdf-lib |
| UI | React 18 + TypeScript | Component framework |
| Styling | Tailwind CSS v3 | Dark-theme utility styling |
| Build | Vite 5 | Dev server + production bundler |

## Project Structure

```
src/
  App.tsx                    — Main entry: orchestrates all state, layout, file I/O
  main.tsx                   — React root mount
  index.css                  — Tailwind base + custom layer/overlay CSS
  types.ts                   — Shared TypeScript interfaces

  context/
    EditorContext.tsx        — Global editor state via useReducer + Context API
                               Tracks: tool, scale, selectedElement, changes (Map), undo/redo stacks

  components/
    DropZone.tsx             — File upload (drag-drop + click) landing page
    Toolbar.tsx              — Left icon toolbar (Select/Edit Text/Replace Image tools + zoom)
    PagePanel.tsx            — Left thumbnail panel: rotate, delete, reorder pages; merge PDF button
    PDFPage.tsx              — Single page: base canvas + patch canvas + text overlays + image overlays
    EditPanel.tsx            — Right panel: font info display, text textarea, image replacement UI
    Header.tsx               — (empty stub; header is inlined in App.tsx)

  utils/
    fontMap.ts               — Maps PDF internal font names → CSS font-family + weight/style
                               Also maps to pdf-lib StandardFonts for export
    pdfParser.ts             — Loads PDF with PDF.js, renders pages, extracts TextItemData + ImageItemData
    pdfExporter.ts           — Applies changes and page ops to pdf-lib doc; exports Uint8Array
```

## Core Data Flow

```
File upload → pdfParser.loadPDF() → PDFDocumentProxy (pdfjs)
           → pdfParser.extractPageData() per page →
               TextItemData[] (position, font, color, PDF coords)
               ImageItemData[] (position, PDF coords, XObject name)

User clicks text (editText mode) →
  SELECT_ELEMENT → EditPanel shows font info + textarea
  User types → APPLY_TEXT_CHANGE → changes Map updated
  PDFPage patch canvas redraws white rect + new text

User clicks image (replaceImage mode) →
  file input opens → APPLY_IMAGE_CHANGE → changes Map updated
  PDFPage patch canvas draws replacement image preview

Download PDF →
  exportPDF(originalBytes, { changes, pageOps, pageOrder, mergePDFs, watermarkText })
  → pdf-lib: apply text changes (white rect + drawText)
  → pdf-lib: apply image changes (white rect + drawImage)
  → pdf-lib: reorder/delete/rotate pages
  → pdf-lib: append merged PDFs
  → pdf-lib: draw watermark text if set
  → save() → downloadPDF()
```

## Key Implementation Details

### Text Extraction & Positioning (pdfParser.ts)
- `page.getTextContent()` returns `TextItem[]` with `transform`, `str`, `fontName`, `width`, `height`
- Viewport transform maps PDF coords (bottom-left origin) → canvas coords (top-left origin)
- `pdfjsLib.Util.transform(viewport.transform, item.transform)` gives canvas [a,b,c,d,x,y]
- Font CSS is captured by rendering text layer into hidden div and reading computed styles
- Canvas coords stored in `TextItemData.canvas*` fields; PDF coords in `TextItemData.pdf*`

### Image Detection (pdfParser.ts)
- `page.getOperatorList()` returns all drawing operations
- Graphics state matrix tracked through `OPS.save`/`OPS.restore`/`OPS.transform`
- `OPS.paintImageXObject` / `OPS.paintImageXObjectRepeat` hit → compute bounding box from CTM
- Four corners of unit square transformed through current CTM → canvas bounding box
- Canvas → PDF coord: `pdfX = canvasX / scale`, `pdfY = pageHeight - (canvasY + canvasHeight) / scale`

### Font Matching (fontMap.ts)
- `mapPdfFont(pdfFontName)` checks regex patterns for common font families
- Strips SUBSET prefix (e.g., `ABCDEF+HelveticaNeue-Bold`)
- Returns `{ family, weight, style }` for CSS + `pdfLibFont()` for StandardFonts key
- Falls back to `Arial, sans-serif` / `Helvetica` for unknown fonts

### Export (pdfExporter.ts)
- Text change: `page.drawRectangle(white)` then `page.drawText(newText, { font, size, color })`
- Image change: `page.drawRectangle(white)` then `page.drawImage(embeddedImage, { x, y, w, h })`
- Page reorder: creates new `PDFDocument`, copies pages in `pageOrder` order, skipping deleted
- Page rotation: `page.setRotation(degrees(rotation))`
- Watermark: `page.drawText()` with opacity 0.15, 45° rotation
- Merge: `outDoc.copyPages(extraDoc, indices)` + `outDoc.addPage()`

### State Management (EditorContext.tsx)
- `useReducer` with `EditorState` containing `changes: Map<string, Change>`
- `undoStack: Map<string, Change>[]` and `redoStack` for undo/redo
- Key actions: `APPLY_TEXT_CHANGE`, `APPLY_IMAGE_CHANGE`, `SELECT_ELEMENT`, `SET_TOOL`, `UNDO`, `REDO`, `RESET`

## Known Issues & Improvement Areas

### Critical Fixes Needed
1. **Font size accuracy**: Text size in export uses `item.pdfHeight * 0.85` heuristic — should use the actual PDF font size from the transform matrix directly
2. **Text baseline offset**: Some text items may appear vertically misaligned on canvas overlay vs. actual PDF text
3. **Image detection edge cases**: Heavily transformed or masked images may not be detected by the CTM tracking
4. **Color extraction**: Text color defaults to black; rendered text layer color is read but may not be accurate for all PDFs
5. **Multi-line text editing**: Currently edits a single text span; doesn't reflow multiple spans that form a paragraph

### Features to Add (Priority Order)
1. **OCR** (inspired by Stirling-PDF): For scanned PDFs with no text layer, integrate Tesseract.js to extract text
2. **Add new text box**: Click empty area to insert a new text box (currently only edits existing text)
3. **Redact/blackout**: Draw black rectangles over sensitive content for redaction
4. **PDF password protection**: Add/remove password using pdf-lib encryption
5. **Compress PDF**: Reduce file size (limited in browser; could re-encode images at lower quality)
6. **PDF to images**: Export each page as PNG/JPEG download
7. **Form fields**: Detect and fill PDF form fields (AcroForm)
8. **Annotations**: Add sticky notes, highlights, underlines
9. **Digital signatures**: Add signature image or typed signature
10. **Split PDF**: Download specific page ranges as separate PDFs

### Performance Improvements
- Large PDFs (50+ pages) slow to load; add virtual scrolling for page list
- Text overlay render is synchronous; consider web workers for PDF.js operations
- Scale change re-extracts all page data; cache at multiple scales

### Code Quality
- `PagePanel.tsx`: `useEditor` is called inside but `dispatch` from it is unused — remove or use it
- `PDFPage.tsx`: `displayText` variable is computed but unused
- Add proper error boundaries around each PDFPage render
- Missing accessibility (ARIA labels, keyboard navigation for text overlays)
- No test suite; add Vitest unit tests for `fontMap.ts`, `pdfExporter.ts`, coordinate math

## Dev Commands

```bash
npm run dev      # Start dev server at http://localhost:5173
npm run build    # TypeScript check + production build
npm run preview  # Serve production build locally
```

## PDF.js Worker Note

Worker is loaded from CDN in `pdfParser.ts`:
```typescript
pdfjsLib.GlobalWorkerOptions.workerSrc =
  `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js`;
```
For offline/production use, bundle the worker locally via `?url` import.

## Testing with the Sample PDF

The project was built using an American Express account review email PDF as the test case. It has:
- Standard PDF fonts (Helvetica/Arial-family)
- Multiple pages (5 pages)
- Text at various sizes (body text ~10-12pt, heading ~18-24pt)
- One embedded image (the American Express logo + card image)

To test: open `Gmail - We need some information from you.pdf` in the editor, switch to Edit Text mode (T), click any text block, edit in the right panel, then switch to Replace Image (I) and click the logo.
