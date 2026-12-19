import type { Command } from './commands';
import { focus } from './focus';
import type { Direction } from './paneNav';

export const TAB_CLOSE = 'tab.close';
export const TAB_NEXT = 'tab.next';
export const TAB_PREV = 'tab.prev';
/** A list's action on the row under its cursor: stage or unstage a file, or in review mark it viewed. */
export const LIST_ACT = 'list.act';
/** Into the task sidebar view's search box, its text selected. */
export const LIST_SEARCH = 'list.search';
const AGENT = 'agent';

/** A move with no pane that way is inert, so the key still reaches the focused element, but in a terminal. */
const towards = (dir: Direction): Command => ({
  id: `pane.${dir}`,
  label: `Focus pane ${dir === 'up' ? 'above' : dir === 'down' ? 'below' : `to the ${dir}`}`,
  category: 'Navigation',
  enabled: () => focus.canMove(dir),
  run: () => focus.move(dir),
});

/** Commands about the panes: those only the focused pane answers, and moving between them. */
export const paneCommands: readonly Command[] = [
  {
    id: TAB_CLOSE,
    label: 'Close tab',
    category: 'Editor',
    keys: { darwin: ['Meta+w'], other: ['Ctrl+w'] },
    panes: ['editor', 'shellDrawer'],
  },
  // Shift turns [ into {, so these match the physical key.
  {
    id: TAB_NEXT,
    label: 'Next tab',
    category: 'Editor',
    keys: { darwin: ['Meta+Shift+code:BracketRight'], other: ['Ctrl+PageDown'] },
    panes: ['editor', 'shellDrawer'],
  },
  {
    id: TAB_PREV,
    label: 'Previous tab',
    category: 'Editor',
    keys: { darwin: ['Meta+Shift+code:BracketLeft'], other: ['Ctrl+PageUp'] },
    panes: ['editor', 'shellDrawer'],
  },
  {
    id: LIST_ACT,
    label: 'Stage file or mark viewed',
    category: 'Git',
    keys: { darwin: ['Meta+Enter'], other: ['Ctrl+Enter'] },
    panes: ['sidebarList'],
  },
  {
    id: LIST_SEARCH,
    label: 'Search this view',
    category: 'Task sidebar',
    keys: { darwin: ['Meta+f'], other: ['Ctrl+f'] },
    panes: ['sidebarList'],
  },
  {
    id: 'pane.agent',
    label: 'Focus agent terminal',
    category: 'Navigation',
    enabled: () => focus.get(AGENT) !== undefined,
    run: () => focus.land(AGENT),
  },
  towards('left'),
  towards('right'),
  towards('up'),
  towards('down'),
  {
    id: 'pane.next',
    label: 'Next pane',
    category: 'Navigation',
    keys: { darwin: ['F6'], other: ['F6'] },
    enabled: () => focus.canWalk(),
    run: () => focus.walk(1),
  },
  {
    id: 'pane.prev',
    label: 'Previous pane',
    category: 'Navigation',
    keys: { darwin: ['Shift+F6'], other: ['Shift+F6'] },
    enabled: () => focus.canWalk(),
    run: () => focus.walk(-1),
  },
];
