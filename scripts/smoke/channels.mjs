// The bus channels the smoke run expects handlers on (cdp.mjs checkBus), and
// the ones the renderer subscribes to that it never expects while the app
// idles. __tests__/channels.test.ts holds both against the renderer's
// `bus.on` calls, so a new subscriber fails `pnpm verify`, not only the smoke
// run.

/** Every bus channel that has handlers while the app idles, with how many. Exactly these. */
export const CHANNELS = {
  'agent:scratchpadChanged': 1,
  'conversation:changed': 1,
  'conversation:dock': 1,
  'conversation:live': 1,
  'app:focusTask': 1,
  // Dash's shortcuts, pressed in a frame.
  'app:frameKey': 1,
  'app:openPr': 1,
  'app:orchestratorAccessRequest': 1,
  'app:orchestratorAccessRequestEnded': 1,
  // The menu's clicks, run as commands.
  'app:runCommand': 1,
  'app:showFile': 1,
  'app:toast': 1,
  // The runtime store's feeds.
  'pty:activity': 1,
  'pty:statusLine': 1,
  'claude:billing': 1,
  'usage:limit': 1,
  'usage:rateLimits': 1,
  'pty:remoteControlChanged': 1,
  'pty:remoteControlNotice': 1,
  // The update features' state.
  'autoUpdate:status': 1,
  'claudeUpdate:state': 1,
  // The dev memory log's report request; smoke runs a dev build.
  'devMemory:requestReport': 1,
  // Memory's new-memory badges.
  'memory:newCount': 1,
  // The sidebar's supervisor sessions.
  'session:list': 1,
  // The projects store's per-task totals and usage's global sum.
  'tokenStats:totals': 2,
  // The projects store's task reload, usage's global sum and the levels of a task.
  'task:changed': 3,
  // The accounts store, and the projects store's reload of the task lists.
  'accounts:changed': 2,
  'levels:changed': 1,
  // The comments store's reload and review's summaries.
  'diffComments:changed': 2,
  // Review's linked-PR refresh.
  'pr:linkedChanged': 1,
  // The HTML previews' pages main had to stop.
  'editor:pageSaid': 1,
  'editor:pagesStopped': 2,
  // The files' tree version, which the editor workspace's listing and the git
  // status watch follow (onTreeChanged), so it is one handler however many follow.
  'editor:treeChanged': 1,
  // The commit run's store.
  'git:commitEvent': 1,
  // A link a page sent to a new window.
  'links:incoming': 1,
  'memory:changed': 1,
  'ports:configChanged': 1,
  'ports:liveness': 1,
  'ports:restartRequested': 1,
  'service:changed': 1,
  'wizard:migrated': 1,
  'project:changed': 1,
  'systemHealth:alert': 1,
  'settings:values': 1,
  'systemHealth:snapshot': 1,
  'task:noticeHeld': 1,
  'wizard:dismiss': 1,
  'wizard:show': 1,
};
/** What a shown task's terminal drawer adds on top: its one tab feed (drawerTabsFeed), however often it was switched to. */
export const DRAWER = {
  'drawerTabs:changed': 1,
  'service:changed': 1,
  'service:focusTab': 1,
};
/** What the active task's git status watch adds when its project has git: it hears git's changes (the tree's come through the files' one handler). */
export const GIT_WATCH = { 'git:statusChanged': 1 };
/** What the editor's code intelligence adds once an editor has loaded (installLsp), for the page's life. */
export const LSP = { 'lsp:diagnostics': 1, 'lsp:statusChanged': 1 };
/** Per-id channel families, whose handlers come and go with what is open. */
export const PER_ID = [/^pty:(data|exit):/];

/**
 * Channels the renderer subscribes to that have no handler while the app
 * idles and no overlay above, so the smoke run never expects them.
 */
export const NOT_IDLE = [
  // The new-project wizard's scaffold terminal, while it is shown (ScaffoldTerminal).
  'scaffold:exit',
];
