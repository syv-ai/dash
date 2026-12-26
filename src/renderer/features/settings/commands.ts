import type { Command } from '@renderer/state/keyboard';
import { useUi } from '@renderer/state/ui';
import { SETTINGS_TABS, type SettingsTab } from './tabs';

/** What else a page is looked for as. */
const KEYWORDS: Partial<Record<SettingsTab, readonly string[]>> = {
  accounts: ['sign in', 'limit circles'],
  usage: ['rate limits', 'accounts'],
};

export const settingsCommands: readonly Command[] = [
  {
    id: 'app.settings',
    label: 'Open settings',
    category: 'Navigation',
    keys: { darwin: ['Meta+,'], other: ['Ctrl+,'] },
    run: () => {
      const ui = useUi.getState();
      if (ui.showSettings) ui.closeSettings();
      else ui.openSettings();
    },
  },
  ...(Object.keys(SETTINGS_TABS) as SettingsTab[]).map(
    (tab): Command => ({
      id: `settings.${tab}`,
      label: `Settings: ${SETTINGS_TABS[tab]}`,
      category: 'Settings',
      keywords: KEYWORDS[tab],
      run: () => useUi.getState().openSettings(tab),
    }),
  ),
];
