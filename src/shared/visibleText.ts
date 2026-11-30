/**
 * Control and format characters (bidi overrides, zero-width joiners), line and paragraph separators,
 * lone surrogates, and code points that draw nothing: the default-ignorables (Hangul fillers, variation
 * selectors) and the blank braille cell, which the property leaves out. Each can make a name read as
 * something it isn't (`inv‮fdp.html` shows as a pdf).
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}⠀]/gu;
/** A run of spaces could push an extension out of view (`report.pdf      .html`). */
const SPACES = /\s+/gu;
/** A grapheme may carry any number of combining marks; this bounds its length too. */
const CODE_UNITS_PER_GRAPHEME = 4;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** `raw` as it may be shown to the person: stripped of what could disguise it, spaces collapsed, trimmed, cut to `max` graphemes with `…`. */
export function visibleText(raw: string, max = Infinity): string {
  const text = raw.replace(UNSEEN, '').replace(SPACES, ' ').trim();
  if (text.length <= max) return text;
  const parts = Array.from(graphemes.segment(text), (s) => s.segment);
  const capped = parts.length > max ? parts.slice(0, max).join('') : text;
  const limit = max * CODE_UNITS_PER_GRAPHEME;
  if (capped.length > limit) return `${capped.slice(0, limit).replace(/\p{Cs}$/u, '')}…`;
  return capped === text ? text : `${capped}…`;
}
