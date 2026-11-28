import type { StoreModule } from '@renderer/platform';
import { readCliWhenSettingsOpen } from './resources';
import { detectIdes, syncAutoUpdate, syncSettings } from './settingsSync';
import { syncTheme } from './themeSync';

/** Settings out to main and to the look: every synced setting, auto-update,
 *  the theme and terminal font, the installed IDEs, and the CLI probe read
 *  again as Settings opens. */
export const settingsSyncModule: StoreModule = {
  name: 'settingsSync',
  after: ['settings', 'projects'],
  init({ add }) {
    add(syncSettings());
    add(syncAutoUpdate());
    add(syncTheme());
    add(detectIdes());
    add(readCliWhenSettingsOpen());
  },
};
