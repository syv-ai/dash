import type { CommandPriority } from '@shared/commandPriority';

/*
 * The legal values of the settings whose domain only the renderer knows (the
 * ones main shares live in @shared): what the store's codecs accept, and what
 * the features that act on a setting read it as.
 */

export const COMMAND_PRIORITY_LABELS: Record<CommandPriority, string> = {
  normal: 'Normal',
  low: 'Low',
};

/** Put a session to sleep once it has rested, seen, this long. */
export const AUTO_SLEEP_CHOICES = ['off', '1h', '2h', '4h', '8h'] as const;
export type AutoSleepAfter = (typeof AUTO_SLEEP_CHOICES)[number];

export const AUTO_SLEEP_LABELS: Record<AutoSleepAfter, string> = {
  off: 'Never',
  '1h': 'After 1 hour',
  '2h': 'After 2 hours',
  '4h': 'After 4 hours',
  '8h': 'After 8 hours',
};

/** "Terminals kept ready" (the terminal's keptTerminals). */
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

/** When the usage panel warns, per limit. */
export interface UsageThresholds {
  /** Warn when context window usage exceeds this percentage (0-100), or null to disable. */
  contextPercentage: number | null;
  /** Warn when 5-hour rate limit usage exceeds this percentage (0-100), or null to disable. */
  fiveHourPercentage: number | null;
  /** Warn when 7-day rate limit usage exceeds this percentage (0-100), or null to disable. */
  sevenDayPercentage: number | null;
}
