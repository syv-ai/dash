import type { GroupIndex } from './tabs/editorLayout';

/** The focus tracker's id for editor group `index`. */
export const editorPaneId = (index: GroupIndex): string => `editor:${index}`;

/** The holder id of the editor widget in group `index` of the tabs `tabsKey`: it holds the models it shows. */
export const groupHolder = (tabsKey: string, index: GroupIndex): string =>
  `pane:${tabsKey}:${index}`;
