import { HIDEABLE_TABS, type TabChoices } from '@shared/sidebarTabs';
import type { SettingLevel } from '@shared/settingLevels';
import { track } from '@renderer/platform';

/** Where the tabs can be hidden: a main task's choice is its own alone. */
type TabLevel = Exclude<SettingLevel, 'mainTask'>;

/** Count the tabs a change to one level's choices hides. */
export function trackHiddenTabs(level: TabLevel, before: TabChoices, after: TabChoices): void {
  for (const tab of HIDEABLE_TABS) {
    if (after[tab] === 'hide' && before[tab] !== 'hide')
      track('sidebar_tab_hidden', { tab, level });
  }
}
