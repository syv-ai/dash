import { resolveLevels, type LevelValues, type SettingLevel } from './settingLevels';

/**
 * Which of the task sidebar's tabs a person keeps out of sight, per tab, for a
 * task, a project or everywhere. Normal mode's tabs only, and never Files: it
 * is where the sidebar goes when the tab shown is gone.
 */
export const HIDEABLE_TABS = ['history', 'agent', 'issues', 'prs'] as const;
export type HideableTab = (typeof HIDEABLE_TABS)[number];

/** Each tab's one name. Issues is that on every forge, never "Tasks": that word is Dash's own tasks'. */
export const HIDEABLE_TAB_LABELS: Readonly<Record<HideableTab, string>> = {
  history: 'History',
  agent: 'Agent',
  issues: 'Issues',
  prs: 'PRs',
};

/** What the Agent tab is called with the Context tab setting on. */
export const CONTEXT_TAB_LABEL = 'Context';

/** A tab's name as the person has it: Agent's hangs on the Context tab setting. */
export const tabLabel = (tab: HideableTab, contextTab: boolean): string =>
  tab === 'agent' && contextTab ? CONTEXT_TAB_LABEL : HIDEABLE_TAB_LABELS[tab];

export const TAB_CHOICES = ['show', 'hide'] as const;
export type TabChoice = (typeof TAB_CHOICES)[number];

/** What one level says of the tabs; one it leaves out inherits (at the app's level: shows). */
export type TabChoices = Partial<Record<HideableTab, TabChoice>>;

/** A change to one level's choices: null leaves a tab to the wider levels, one left out stays as it is. */
export type TabChoicesChange = Partial<Record<HideableTab, TabChoice | null>>;

/** The levels' choices. */
export type TabLevels = LevelValues<TabChoices>;

/** The tab's choice with every level heard, and the level it comes from. */
export function tabChoice(
  { task, project, app }: TabLevels,
  tab: HideableTab,
): { value: TabChoice; from: SettingLevel } {
  return resolveLevels({ task: task?.[tab], project: project?.[tab], app: app[tab] ?? 'show' });
}

/** The tabs hidden with every level heard. */
export function hiddenTabs(levels: TabLevels): HideableTab[] {
  return HIDEABLE_TABS.filter((tab) => tabChoice(levels, tab).value === 'hide');
}

/** `choices` with the tab set, or with undefined left to the wider levels. */
export function withTabChoice(
  choices: TabChoices,
  tab: HideableTab,
  choice: TabChoice | undefined,
): TabChoices {
  const next = { ...choices };
  if (choice) next[tab] = choice;
  else delete next[tab];
  return next;
}

/** The choices in a stored value, anything else in it dropped. */
export function parseTabChoices(value: unknown): TabChoices {
  if (!value || typeof value !== 'object') return {};
  const stored = value as Record<string, unknown>;
  const result: TabChoices = {};
  for (const tab of HIDEABLE_TABS) {
    const choice = TAB_CHOICES.find((c) => c === stored[tab]);
    if (choice) result[tab] = choice;
  }
  return result;
}
