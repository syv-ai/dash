import { useMemo } from 'react';
import type { ITheme } from '@xterm/xterm';
import { useSettings } from '@renderer/state/settings';
import { resolveTheme } from '@renderer/features/terminal';
import { useIsDark } from './useIsDark';

/** The terminal palette Settings picked, in the app's light or dark: what the
 *  task's terminal and the editor beside it paint with. */
export function useResolvedTerminalTheme(): ITheme {
  const themeId = useSettings((s) => s.terminalTheme);
  const isDark = useIsDark();
  return useMemo(() => resolveTheme(themeId, isDark), [themeId, isDark]);
}
