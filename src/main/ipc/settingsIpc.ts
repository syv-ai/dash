import { nativeTheme } from 'electron';
import { settingsContract } from '@shared/ipc/contracts';
import { taskSessionService } from '@main/services/session';
import { settingsService } from '@main/services/settings';
import { implement } from './implement';

/** The settings main keeps, as a window changes them, and how that window looks. */
export function registerSettingsIpc(): void {
  implement(settingsContract, {
    'settings:change': (_event, patch) => settingsService.change(patch),
    'settings:adopt': (_event, { kept }) => settingsService.adopt(kept),
    'settings:push': (_event, { isDark, themeSource }) => {
      if (isDark !== undefined) taskSessionService.setAppIsDark(isDark);
      if (themeSource !== undefined) nativeTheme.themeSource = themeSource;
    },
  });
}
