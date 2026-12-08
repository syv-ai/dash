import type { Command } from './commands';

export const TAB_CLOSE = 'tab.close';

/** Commands only a pane answers: each runs the focused pane's handler, and is inert where it has none. */
export const paneCommands: readonly Command[] = [
  {
    id: TAB_CLOSE,
    label: 'Close tab',
    category: 'Editor',
    keys: { darwin: ['Meta+w'], other: ['Ctrl+w'] },
    panes: ['editor', 'shellDrawer'],
  },
];
