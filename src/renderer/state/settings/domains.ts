/*
 * The legal values of the settings whose domain only the renderer knows (the
 * ones main shares live in @shared): what the store's codecs accept, and what
 * the features that act on a setting read it as.
 */

/** Put a session to sleep once it has rested, seen, this long (D59). */
export const AUTO_SLEEP_CHOICES = ['off', '1h', '2h', '4h', '8h'] as const;
export type AutoSleepAfter = (typeof AUTO_SLEEP_CHOICES)[number];

export const AUTO_SLEEP_LABELS: Record<AutoSleepAfter, string> = {
  off: 'Never',
  '1h': 'After 1 hour',
  '2h': 'After 2 hours',
  '4h': 'After 4 hours',
  '8h': 'After 8 hours',
};

/** "Terminals kept ready": the range tops out at 14, leaving room for the
 *  session attach modal (the terminal's keptTerminals). */
export const KEPT_READY_MIN = 2;
export const KEPT_READY_MAX = 14;
export const KEPT_READY_DEFAULT = 5;

/** Rounds and clamps a kept-ready count into KEPT_READY_MIN..MAX. */
export function clampKeptReady(n: number): number {
  if (!Number.isFinite(n)) return KEPT_READY_DEFAULT;
  return Math.min(KEPT_READY_MAX, Math.max(KEPT_READY_MIN, Math.round(n)));
}

/** The terminal palettes by id; the terminal holds each one's colours
 *  (`TERMINAL_THEMES`, typed by this list). */
export const TERMINAL_THEME_IDS = [
  'default',
  'dracula',
  'solarized-dark',
  'solarized-light',
  'nord',
  'one-dark',
  'tokyo-night',
  'gruvbox-dark',
  'catppuccin-mocha',
  'rose-pine',
  'kanagawa',
  'github-dark',
  'monokai',
  'everforest',
] as const;
export type TerminalThemeId = (typeof TERMINAL_THEME_IDS)[number];
