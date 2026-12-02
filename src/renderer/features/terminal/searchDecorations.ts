import type { ISearchOptions } from '@xterm/addon-search';
import { hslChannelsToHex } from '@renderer/lib';

type Decorations = NonNullable<ISearchOptions['decorations']>;

/** `#rrggbbaa` → [r, g, b, a], each 0–1. */
function channels(hex: string): [number, number, number, number] {
  const at = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return [at(1), at(3), at(5), at(7)];
}

const toHex = (v: number) =>
  Math.round(v * 255)
    .toString(16)
    .padStart(2, '0');

/**
 * A role token's channels as an opaque `#rrggbb`, a translucent one laid over
 * `under` (the terminal's `well`): xterm's search decorations take only that
 * format. `null` when either can't be read.
 */
export function opaqueRole(token: string, under: string): string | null {
  const top = hslChannelsToHex(token);
  const base = hslChannelsToHex(under);
  if (!top || !base) return null;
  const [r, g, b, a] = channels(top);
  const [br, bg, bb] = channels(base);
  const mix = (c: number, u: number) => toHex(c * a + u * (1 - a));
  return `#${mix(r, br)}${mix(g, bg)}${mix(b, bb)}`;
}

/**
 * The find bar's match marks from the page's role tokens (`read` returns a
 * custom property's HSL channels), so they follow the theme: every match on
 * the selection wash, the current one ringed in the focus colour (where you
 * are, as a focus ring says), the scrollbar's marks in ink-3 and focus.
 */
export function searchDecorations(read: (token: string) => string): Decorations {
  const well = read('--well');
  const role = (token: string, fallback: string) => opaqueRole(read(token), well) ?? fallback;
  const match = role('--select', '#515c6a');
  const focus = role('--focus', '#6fa4e6');
  return {
    matchBackground: match,
    matchBorder: 'transparent',
    matchOverviewRuler: role('--ink-3', '#a9adb3'),
    activeMatchBackground: match,
    activeMatchBorder: focus,
    activeMatchColorOverviewRuler: focus,
  };
}

/** `searchDecorations` from the theme now on the page. */
export function pageSearchDecorations(): Decorations {
  const style = getComputedStyle(document.documentElement);
  return searchDecorations((token) => style.getPropertyValue(token));
}
