/** The kinds of region that hold focus; a command's `panes` names them. */
export type PaneKind =
  | 'appSidebar'
  | 'agentTerminal'
  | 'shellDrawer'
  | 'editor'
  | 'sidebarList'
  | 'details';

/** One pane on screen: 'appSidebar', 'agent', 'drawer', 'editor:0', 'list', 'details'. */
export type PaneId = string;
