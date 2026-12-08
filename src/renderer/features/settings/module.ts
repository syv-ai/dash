import type { StoreModule } from '@renderer/platform';
import { commands } from '@renderer/state/keyboard';
import { settingsCommands } from './commands';
import { readCliWhenSettingsOpen } from './resources';
import { syncAutoUpdate, syncSettings } from './settingsSync';
import { syncTheme } from './themeSync';

/** Settings out to main and to the look: every synced setting, auto-update,
 *  the theme and terminal font, and the CLI probe read again as Settings
 *  opens; and the command that opens Settings. */
export const settingsSyncModule: StoreModule = {
  name: 'settingsSync',
  after: ['settings', 'keyboard'],
  init({ add }) {
    add(commands.register(settingsCommands));
    add(syncSettings());
    add(syncAutoUpdate());
    add(syncTheme());
    add(readCliWhenSettingsOpen());
  },
};
