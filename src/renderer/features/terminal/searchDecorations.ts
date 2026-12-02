import type { ISearchOptions } from '@xterm/addon-search';
import type { ITheme } from '@xterm/xterm';
import { hslChannelsToHex } from '@renderer/lib';

type Decorations = NonNullable<ISearchOptions['decorations']>;
type Rgb = [number, number, number];

/** A match's least contrast against the terminal's background, about where
 *  Dash's own themes tune their selection (1.5–1.7:1): a theme whose
 *  selection is fainter (Solarized's, near 1.1:1) is lifted to it. Not more,
 *  as the text on a match loses what the match gains. */
const MATCH_CONTRAST = 1.7;
/** How far each step moves a too-faint match toward the foreground. */
const MATCH_STEP = 0.12;

/** `#rgb`, `#rrggbb` or `#rrggbbaa` → its channels (0–1) and alpha; null for
 *  anything else (a theme may leave a colour out, or name it otherwise). */
function parse(hex: string | undefined): { rgb: Rgb; a: number } | null {
  if (!hex || !/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)) return null;
  const full =
    hex.length === 4
      ? `#${[...hex.slice(1)].map((c) => c + c).join('')}`
      : hex;
  const at = (i: number) => parseInt(full.slice(i, i + 2), 16) / 255;
  return { rgb: [at(1), at(3), at(5)], a: full.length === 9 ? at(7) : 1 };
}

const toHex = ([r, g, b]: Rgb) =>
  `#${[r, g, b]
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** WCAG relative luminance. */
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG contrast ratio between two colours. */
export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/**
 * The find bar's marks from the xterm theme in use, so they sit on the
 * terminal's own background whatever the app's theme: every match on the
 * theme's selection colour laid over its background, moved toward its
 * foreground until it clears `MATCH_CONTRAST`; the current one ringed in
 * `focus` (where you are, as a focus ring says), `#rrggbb` like the rest,
 * as xterm's search decorations take no other format.
 */
export function searchDecorations(theme: ITheme, focus: string): Decorations {
  const bg = parse(theme.background)?.rgb ?? [0, 0, 0];
  const fg = parse(theme.foreground)?.rgb ?? (luminance(bg) > 0.5 ? [0, 0, 0] : [1, 1, 1]);
  const selection = parse(theme.selectionBackground);
  let match: Rgb = selection ? mix(bg, selection.rgb, selection.a) : mix(bg, fg, 0.2);
  for (let i = 0; i < 8 && contrast(match, bg) < MATCH_CONTRAST; i++)
    match = mix(match, fg, MATCH_STEP);
  const hex = toHex(match);
  return {
    matchBackground: hex,
    matchBorder: 'transparent',
    matchOverviewRuler: hex,
    activeMatchBackground: hex,
    activeMatchBorder: focus,
    activeMatchColorOverviewRuler: focus,
  };
}

/** The page's `--focus` role as `#rrggbb`; `fallback` before the CSS applies. */
export function pageFocus(fallback = '#6fa4e6'): string {
  if (typeof document === 'undefined') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue('--focus');
  return hslChannelsToHex(value)?.slice(0, 7) ?? fallback;
}
