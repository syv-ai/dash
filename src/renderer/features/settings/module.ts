import type { StoreModule } from '@renderer/platform';
import { readCliWhenSettingsOpen } from './resources';
import { syncAutoUpdate, syncSettings } from './settingsSync';
import { syncTheme } from './themeSync';

/** Settings out to main and to the look: every synced setting, auto-update,
 *  the theme and terminal font, and the CLI probe read again as Settings opens. */
export const settingsSyncModule: StoreModule = {
  name: 'settingsSync',
  after: ['settings'],
  init({ add }) {
    add(syncSettings());
    add(syncAutoUpdate());
    add(syncTheme());
    add(readCliWhenSettingsOpen());
  },
};
