import { HIDEABLE_TABS, type TabChoices } from '@shared/sidebarTabs';
import type { SettingLevel } from '@shared/settingLevels';
import { track } from '@renderer/platform';

/** Count the tabs a change to one level's choices hides. */
export function trackHiddenTabs(level: SettingLevel, before: TabChoices, after: TabChoices): void {
  for (const tab of HIDEABLE_TABS) {
    if (after[tab] === 'hide' && before[tab] !== 'hide')
      track('sidebar_tab_hidden', { tab, level });
  }
}
