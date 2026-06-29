// CSS stacks for Apple system fonts, ordered to land on the real font when the
// document is viewed/edited on macOS (where these PDFs are usually produced).
const SF = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", ".SFNSText", "Helvetica Neue", Helvetica, Arial, sans-serif';
const HN = '"Helvetica Neue", "HelveticaNeue", Helvetica, Arial, sans-serif';

// Maps PDF font name fragments → CSS font-family + weight/style
const fontRules: { pattern: RegExp; family: string; weight: string; style: string }[] = [
  // Apple San Francisco system font (".SFUI", ".SFNSText", "SFProText", "SF Pro").
  // Must come before the generic helvetica rules. New glyphs the embedded subset
  // lacks fall back to this stack, so it must resolve to the real system font.
  { pattern: /(sfui|sf-?pro|sfpro|san ?francisco|\.sfns|\.sf ?ns|\.sf ?ui).*(bold|semibold|heavy|black)/i, family: SF, weight: '700', style: 'normal' },
  { pattern: /(sfui|sf-?pro|sfpro|san ?francisco|\.sfns|\.sf ?ns|\.sf ?ui).*(italic|oblique)/i, family: SF, weight: '400', style: 'italic' },
  { pattern: /(sfui|sf-?pro|sfpro|san ?francisco|\.sfns|\.sf ?ns|\.sf ?ui)/i, family: SF, weight: '400', style: 'normal' },

  // Helvetica Neue (subset prefix may already be stripped, so match bare name too).
  { pattern: /helveticaneue.*bold.*(italic|oblique)|helveticaneue.*boldoblique/i, family: HN, weight: '700', style: 'italic' },
  { pattern: /helveticaneue.*(bold|medium)/i, family: HN, weight: '700', style: 'normal' },
  { pattern: /helveticaneue.*(italic|oblique)/i, family: HN, weight: '400', style: 'italic' },
  { pattern: /helveticaneue.*(light|thin)/i, family: HN, weight: '300', style: 'normal' },
  { pattern: /helveticaneue/i, family: HN, weight: '400', style: 'normal' },

  { pattern: /helvetica.*bold.*oblique|helvetica.*boldoblique/i, family: 'Helvetica, Arial, sans-serif', weight: '700', style: 'italic' },
  { pattern: /helvetica.*bold/i, family: 'Helvetica, Arial, sans-serif', weight: '700', style: 'normal' },
  { pattern: /helvetica.*oblique|helvetica.*italic/i, family: 'Helvetica, Arial, sans-serif', weight: '400', style: 'italic' },
  { pattern: /helvetica/i, family: 'Helvetica, Arial, sans-serif', weight: '400', style: 'normal' },

  { pattern: /arial.*bold.*italic|arial.*bolditalic/i, family: 'Arial, Helvetica, sans-serif', weight: '700', style: 'italic' },
  { pattern: /arial.*bold/i, family: 'Arial, Helvetica, sans-serif', weight: '700', style: 'normal' },
  { pattern: /arial.*italic/i, family: 'Arial, Helvetica, sans-serif', weight: '400', style: 'italic' },
  { pattern: /arial/i, family: 'Arial, Helvetica, sans-serif', weight: '400', style: 'normal' },

  { pattern: /calibri.*bold.*italic/i, family: 'Calibri, Candara, Segoe UI, sans-serif', weight: '700', style: 'italic' },
  { pattern: /calibri.*bold/i, family: 'Calibri, Candara, Segoe UI, sans-serif', weight: '700', style: 'normal' },
  { pattern: /calibri.*italic/i, family: 'Calibri, Candara, Segoe UI, sans-serif', weight: '400', style: 'italic' },
  { pattern: /calibri/i, family: 'Calibri, Candara, Segoe UI, sans-serif', weight: '400', style: 'normal' },

  { pattern: /times.*bold.*italic|times.*bolditalic/i, family: '"Times New Roman", Times, serif', weight: '700', style: 'italic' },
  { pattern: /times.*bold/i, family: '"Times New Roman", Times, serif', weight: '700', style: 'normal' },
  { pattern: /times.*italic/i, family: '"Times New Roman", Times, serif', weight: '400', style: 'italic' },
  { pattern: /times/i, family: '"Times New Roman", Times, serif', weight: '400', style: 'normal' },

  { pattern: /courier.*bold.*oblique|courier.*boldoblique/i, family: '"Courier New", Courier, monospace', weight: '700', style: 'italic' },
  { pattern: /courier.*bold/i, family: '"Courier New", Courier, monospace', weight: '700', style: 'normal' },
  { pattern: /courier.*oblique/i, family: '"Courier New", Courier, monospace', weight: '400', style: 'italic' },
  { pattern: /courier/i, family: '"Courier New", Courier, monospace', weight: '400', style: 'normal' },

  { pattern: /georgia.*bold.*italic/i, family: 'Georgia, serif', weight: '700', style: 'italic' },
  { pattern: /georgia.*bold/i, family: 'Georgia, serif', weight: '700', style: 'normal' },
  { pattern: /georgia.*italic/i, family: 'Georgia, serif', weight: '400', style: 'italic' },
  { pattern: /georgia/i, family: 'Georgia, serif', weight: '400', style: 'normal' },

  { pattern: /verdana.*bold.*italic/i, family: 'Verdana, Geneva, sans-serif', weight: '700', style: 'italic' },
  { pattern: /verdana.*bold/i, family: 'Verdana, Geneva, sans-serif', weight: '700', style: 'normal' },
  { pattern: /verdana/i, family: 'Verdana, Geneva, sans-serif', weight: '400', style: 'normal' },

  { pattern: /tahoma.*bold/i, family: 'Tahoma, Geneva, sans-serif', weight: '700', style: 'normal' },
  { pattern: /tahoma/i, family: 'Tahoma, Geneva, sans-serif', weight: '400', style: 'normal' },

  { pattern: /trebuchet.*bold.*italic/i, family: '"Trebuchet MS", Helvetica, sans-serif', weight: '700', style: 'italic' },
  { pattern: /trebuchet.*bold/i, family: '"Trebuchet MS", Helvetica, sans-serif', weight: '700', style: 'normal' },
  { pattern: /trebuchet/i, family: '"Trebuchet MS", Helvetica, sans-serif', weight: '400', style: 'normal' },

  // Strip SUBSET prefix (e.g. "ABCDEF+HelveticaNeue-Bold")
  { pattern: /\+helveticaneue.*bold.*italic/i, family: '"Helvetica Neue", Helvetica, Arial, sans-serif', weight: '700', style: 'italic' },
  { pattern: /\+helveticaneue.*bold/i, family: '"Helvetica Neue", Helvetica, Arial, sans-serif', weight: '700', style: 'normal' },
  { pattern: /\+helveticaneue.*light/i, family: '"Helvetica Neue", Helvetica, Arial, sans-serif', weight: '300', style: 'normal' },
  { pattern: /\+helveticaneue/i, family: '"Helvetica Neue", Helvetica, Arial, sans-serif', weight: '400', style: 'normal' },

  { pattern: /bold.*italic|bolditalic/i, family: 'Arial, sans-serif', weight: '700', style: 'italic' },
  { pattern: /bold/i, family: 'Arial, sans-serif', weight: '700', style: 'normal' },
  { pattern: /italic|oblique/i, family: 'Arial, sans-serif', weight: '400', style: 'italic' },
  { pattern: /light/i, family: 'Arial, sans-serif', weight: '300', style: 'normal' },
];

export interface FontInfo {
  family: string;
  weight: string;
  style: string;
  cssFont: string;
}

/**
 * Resolve a CSS weight from a PDF font name, including Apple variable-font names
 * like ".SFUI Regular_wdth_opsz110000_GRAD_wght2BC0000" where the *real* weight
 * lives in the `wght` axis (16.16 fixed point: 0x2BC0000 / 65536 = 700), not in
 * the literal "Regular"/"Bold" word. Returns null when the name says nothing.
 */
export function weightFromFontName(name: string): string | null {
  const m = name.match(/wght[_-]?([0-9A-Fa-f]+)/i);
  if (m) {
    let v = parseInt(m[1], 16);
    if (!Number.isNaN(v) && v > 0) {
      if (v > 2000) v = v / 65536; // 16.16 fixed point axis value
      if (v >= 825) return '800';
      if (v >= 550) return '700';
      if (v <= 350) return '300';
      return '400';
    }
  }
  if (/black|heavy|extrabold|ultrabold|\bw9\b|\bw8\b/i.test(name)) return '800';
  if (/bold|semibold|demibold|\bdemi\b|\bw7\b|\bw6\b/i.test(name)) return '700';
  if (/medium|\bw5\b/i.test(name)) return '500';
  if (/light|thin|\bw2\b|\bw3\b/i.test(name)) return '300';
  return null;
}

export function mapPdfFont(pdfFontName: string): FontInfo {
  for (const rule of fontRules) {
    if (rule.pattern.test(pdfFontName)) {
      return {
        family: rule.family,
        weight: rule.weight,
        style: rule.style,
        cssFont: `${rule.style === 'italic' ? 'italic ' : ''}${rule.weight} 1px ${rule.family}`,
      };
    }
  }
  // Default fallback
  return {
    family: 'Arial, Helvetica, sans-serif',
    weight: '400',
    style: 'normal',
    cssFont: '400 1px Arial, sans-serif',
  };
}

// Map detected font back to pdf-lib StandardFonts key
export function pdfLibFont(fontInfo: FontInfo): string {
  const f = fontInfo.family.toLowerCase();
  const bold = fontInfo.weight === '700' || fontInfo.weight === 'bold';
  const italic = fontInfo.style === 'italic';

  if (f.includes('courier')) {
    if (bold && italic) return 'CourierBoldOblique';
    if (bold) return 'CourierBold';
    if (italic) return 'CourierOblique';
    return 'Courier';
  }
  if (f.includes('times')) {
    if (bold && italic) return 'TimesRomanBoldItalic';
    if (bold) return 'TimesRomanBold';
    if (italic) return 'TimesRomanItalic';
    return 'TimesRoman';
  }
  // Helvetica for everything else
  if (bold && italic) return 'HelveticaBoldOblique';
  if (bold) return 'HelveticaBold';
  if (italic) return 'HelveticaOblique';
  return 'Helvetica';
}
