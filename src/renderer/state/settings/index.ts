export { settingsModule, useSettings } from './settingsStore';
export { DEFAULT_KEYBINDINGS, groupByCategory } from './keybindings';
export type { KeyBindingMap } from './keybindings';
export { SYSTEM_DARK_QUERY, resolveIsDark } from './theme';
export {
  AUTO_SLEEP_CHOICES,
  AUTO_SLEEP_LABELS,
  KEPT_READY_DEFAULT,
  KEPT_READY_MAX,
  KEPT_READY_MIN,
  clampKeptReady,
} from './domains';
export type { AutoSleepAfter, TerminalThemeId } from './domains';
/** @internal Test seam: the usage-threshold notification test builds the setting. */
export type { UsageThresholds } from './domains';
/** @internal Test seam: the terminal theme test checks every id has a theme. */
export { TERMINAL_THEME_IDS } from './domains';
