import type { Command } from './commands';

export const TAB_CLOSE = 'tab.close';
/** A list's action on the row under its cursor: stage or unstage a file, or in review mark it viewed. */
export const LIST_ACT = 'list.act';

/** Commands only a pane answers: each runs the focused pane's handler, and is inert where it has none. */
export const paneCommands: readonly Command[] = [
  {
    id: TAB_CLOSE,
    label: 'Close tab',
    category: 'Editor',
    keys: { darwin: ['Meta+w'], other: ['Ctrl+w'] },
    panes: ['editor', 'shellDrawer'],
  },
  {
    id: LIST_ACT,
    label: 'Stage file or mark viewed',
    category: 'Git',
    keys: { darwin: ['Meta+Enter'], other: ['Ctrl+Enter'] },
    panes: ['sidebarList'],
  },
];
