import type { StoreModule } from '@renderer/platform';
import { detectIdes, syncAutoUpdate, syncSettings } from './settingsSync';
import { syncTheme } from './themeSync';

/** Settings out to main and to the look: every synced setting, auto-update,
 *  the theme and terminal font, and the installed IDEs. */
export const settingsSyncModule: StoreModule = {
  name: 'settingsSync',
  after: ['settings', 'projects'],
  init({ add }) {
    add(syncSettings());
    add(syncAutoUpdate());
    add(syncTheme());
    add(detectIdes());
  },
};
