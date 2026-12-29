/**
 * The look follows the settings: the root's `dark`/`light` class, every
 * terminal's theme and font, and main's idea of dark (a session started with
 * no pane, by the control API, takes its colours from it) and its native chrome.
 * Under System the OS's appearance is followed live.
 */
import { ipc, onSelect, type Unsubscribe } from '@renderer/platform';
import { useSettings, SYSTEM_DARK_QUERY, resolveIsDark } from '@renderer/state/settings';
import { resolveTerminalFontValue } from '@renderer/features/terminal';
import { sessionRegistry } from '@renderer/features/terminal/browser';

interface Look {
  dark: boolean;
  terminalTheme: string;
}

function show(next: Look, prev: Look | undefined): void {
  const root = document.documentElement;
  root.classList.toggle('dark', next.dark);
  root.classList.toggle('light', !next.dark);
  sessionRegistry.setAllTerminalThemes(next.terminalTheme, next.dark);
  if (prev?.dark !== next.dark) ipc().send('settings:push', { isDark: next.dark });
}

function showFont(fontId: string): void {
  const resolved = resolveTerminalFontValue(fontId);
  document.documentElement.style.setProperty('--terminal-font', resolved);
  sessionRegistry.setAllTerminalFonts(resolved);
}

/** Show the look now and on every change; returns the unsubscribe. */
export function syncTheme(): Unsubscribe {
  const media = window.matchMedia(SYSTEM_DARK_QUERY);
  const look = (): Look => {
    const { theme, terminalTheme } = useSettings.getState();
    return { dark: resolveIsDark(theme, media.matches), terminalTheme };
  };
  let shown = look();
  show(shown, undefined);
  const refresh = () => {
    const next = look();
    if (next.dark === shown.dark && next.terminalTheme === shown.terminalTheme) return;
    const prev = shown;
    shown = next;
    show(next, prev);
  };
  const offSettings = useSettings.subscribe(refresh);
  media.addEventListener('change', refresh);
  // Menus, dialogs and scrollbars; under System, Chromium's prefers-color-scheme then follows the OS.
  const offChrome = onSelect(
    useSettings,
    (s) => s.theme,
    (themeSource) => ipc().send('settings:push', { themeSource }),
    { immediate: true },
  );
  const offFont = onSelect(useSettings, (s) => s.terminalFontFamily, showFont, { immediate: true });
  return () => {
    offSettings();
    media.removeEventListener('change', refresh);
    offFont();
    offChrome();
  };
}
