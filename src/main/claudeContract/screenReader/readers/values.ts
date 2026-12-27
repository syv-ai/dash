import type { Panel, PanelItem } from '@shared/conversation/panel';

/** What Claude Code writes for a value, and what it is to Dash. */

type Row = Extract<PanelItem, { kind: 'row' }>;
type Field = Extract<PanelItem, { kind: 'field' }>;

/** A switch, by what a setting is set to. */
export const switchOf = (value: string | undefined): { isOn?: boolean } =>
  value === 'on' || value === 'off' ? { isOn: value === 'on' } : {};

/** What a field of a form holds. */
export function heldIn(value: string): Field['holds'] {
  if (!value || value === 'not set') return 'nothing';
  return /^(?:Yes|No)$/.test(value) ? 'yesNo' : 'value';
}

const CHECKED: ReadonlyMap<string, boolean> = new Map([
  ['checked', true],
  ['not checked', false],
]);

/** A row by its state and its label: "plugin-1, parity-market. About plugin-1". */
export function rowOf(state: string, label: string, focused: boolean): Row {
  const [, name = label, about = null] = /^(.+?)(?:, | · )(.+)$/.exec(label) ?? [];
  const isChecked = CHECKED.get(state);
  return {
    kind: 'row',
    state,
    ...(isChecked !== undefined && { isChecked }),
    label,
    name,
    about,
    focused,
  };
}

const COPIES_LINK = /^Copy (?:link|url)$/i;
/** An option that copies a link. */
export const copyOf = (label: string): { copiesLink?: boolean } =>
  COPIES_LINK.test(label) ? { copiesLink: true } : {};

const COPIED = /^Copied (https:\/\/\S+)$/;
/** The link a panel says it copied. */
export function copiedIn(items: readonly PanelItem[]): Pick<Panel, 'copied'> {
  const link = items.flatMap((item) =>
    item.kind === 'text' ? (COPIED.exec(item.text)?.[1] ?? []) : [],
  )[0];
  return link ? { copied: link } : {};
}

/** Which part of Claude Code's settings a panel is, by its tab; Config is the one with settings to change. */
export function settingsOf({ title, tabs }: Pick<Panel, 'title' | 'tabs'>): Panel['settings'] {
  const part = title === 'Settings' && tabs.find(({ selected }) => selected)?.name;
  return part ? { part, hasSwitches: part === 'Config' } : undefined;
}
