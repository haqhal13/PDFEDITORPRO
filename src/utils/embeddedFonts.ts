// Shared registry for the PDF's *original* embedded font programs.
//
// Goal: make edited text on screen look identical to the downloaded PDF. The
// exporter re-embeds the original font program (pdf-lib). If the on-screen canvas
// drew with a CSS approximation ("Arial") instead, the two would diverge. So we
// register each embedded program as a browser FontFace and render the canvas with
// the exact same font — giving true 1:1 in the common case.
//
// For characters the original (subset) font can't render, neither side has the
// glyph; the exporter rasterizes those spans through a canvas using the SAME font
// string this module builds, so screen and PDF still match pixel-for-pixel.

import fontkit from '@pdf-lib/fontkit';

const bytesByRef: Record<string, Uint8Array> = {};
const faceAvailable: Record<string, boolean> = {};
const coverageByRef: Record<string, { hasGlyphForCodePoint?: (cp: number) => boolean } | null> = {};

/** Deterministic CSS family name for an embedded font, derived from its ref so
 *  both the screen and the exporter resolve the same name without extra plumbing. */
export function familyForRef(ref: string): string {
  return 'pdfemb_' + (ref || '').replace(/[^a-zA-Z0-9_]/g, '_');
}

/** Register embedded font programs as browser FontFaces. Idempotent — refs already
 *  registered are skipped. Resolves once every face has loaded (or failed). */
export async function registerEmbeddedFonts(
  store: Map<string, { name: string; data: Uint8Array }>
): Promise<void> {
  const jobs: Promise<void>[] = [];
  for (const [ref, { data }] of store) {
    if (ref in bytesByRef) continue;
    if (!data || data.length === 0) continue;
    bytesByRef[ref] = data;
    const family = familyForRef(ref);
    try {
      // Copy to a standalone ArrayBuffer (data may be a view into a larger buffer).
      const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
      const face = new FontFace(family, buf);
      jobs.push(
        face
          .load()
          .then((f) => {
            (document as unknown as { fonts: FontFaceSet }).fonts.add(f);
            faceAvailable[ref] = true;
          })
          .catch(() => {
            faceAvailable[ref] = false;
          })
      );
    } catch {
      faceAvailable[ref] = false;
    }
  }
  await Promise.all(jobs);
}

/** Whether the embedded font for `ref` loaded successfully as a FontFace. */
export function hasEmbeddedFace(ref: string): boolean {
  return !!ref && faceAvailable[ref] === true;
}

function coverage(ref: string) {
  if (!ref || !bytesByRef[ref]) return null;
  if (!(ref in coverageByRef)) {
    try {
      coverageByRef[ref] = (fontkit as unknown as { create: (b: Uint8Array) => unknown })
        .create(bytesByRef[ref]) as { hasGlyphForCodePoint?: (cp: number) => boolean };
    } catch {
      coverageByRef[ref] = null;
    }
  }
  return coverageByRef[ref];
}

/** true = embedded font covers every char, false = missing some, null = unknown. */
export function embeddedCovers(ref: string, text: string): boolean | null {
  const f = coverage(ref);
  if (!f || typeof f.hasGlyphForCodePoint !== 'function') return null;
  for (const ch of text) {
    if (ch === '\n') continue; // line separator, never drawn
    // Do not skip spaces: a subset font may lack the space glyph, which pdf-lib
    // renders as tofu while the canvas falls back. Treat as not-covered so the
    // exporter rasterises the line and matches the screen.
    const cp = ch.codePointAt(0);
    if (cp != null && !f.hasGlyphForCodePoint(cp)) return false;
  }
  return true;
}

/** CSS font-family list putting the embedded face first (when available), then
 *  the resolved CSS stack as a fallback. Used by the canvas on screen and by the
 *  exporter's rasteriser so both render identically. */
export function familyList(ref: string, cssFamily: string): string {
  const base = cssFamily || 'Arial, sans-serif';
  return hasEmbeddedFace(ref) ? `"${familyForRef(ref)}", ${base}` : base;
}

/** Full canvas font shorthand (`style weight px family`) shared by screen + export. */
export function canvasFont(
  ref: string,
  cssFamily: string,
  fontStyle: string,
  fontWeight: string,
  px: number
): string {
  return `${fontStyle} ${fontWeight} ${px}px ${familyList(ref, cssFamily)}`;
}
