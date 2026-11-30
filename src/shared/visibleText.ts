/**
 * Control and format characters (bidi overrides, zero-width joiners), line and paragraph separators,
 * and letters that draw nothing (Hangul fillers, the blank braille cell): each can make a name read as
 * something it isn't (`inv‮fdp.html` shows as a pdf).
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}ᅟᅠ⠀ㅤﾠ]/gu;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** `raw` as it may be shown to the person: stripped of what could disguise it, trimmed, cut to `max` graphemes with `…`. */
export function visibleText(raw: string, max = Infinity): string {
  const text = raw.replace(UNSEEN, '').trim();
  if (text.length <= max) return text;
  const parts = Array.from(graphemes.segment(text), (s) => s.segment);
  return parts.length > max ? `${parts.slice(0, max).join('')}…` : text;
}
