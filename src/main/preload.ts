import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { EventArgs, IpcBridge, MainEvent, Unsubscribe } from '@shared/ipc';

// The preload is sandboxed and unbundled, so it imports types only: it cannot
// hold the contract's channel list, and `invoke`/`send` pass any `domain:name`
// to main, which registers only the contract's. An event missing from
// STATIC_EVENTS fails to compile.

/** `domain:name`: anything else is refused before it reaches `ipcMain`. */
const CHANNEL = /^[a-z][a-zA-Z]*:[a-z][a-zA-Z]*$/;

function named(channel: string): string {
  if (!CHANNEL.test(channel)) throw new Error(`Not a channel: ${channel}`);
  return channel;
}

const invoke = ((channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(named(channel), ...args)) as IpcBridge['invoke'];

const send = ((channel: string, ...args: unknown[]) =>
  ipcRenderer.send(named(channel), ...args)) as IpcBridge['send'];

// Dash's window takes messages from itself only (Monaco's timers post them). A page that runs
// its scripts in the editor's preview can post to it too, and Monaco's own listener unpacks
// whatever comes, which freezes the window on large ones. Here, as the preload runs before
// any script of the page: this listener has to be the first.
window.addEventListener(
  'message',
  (event) => {
    if (event.source !== window) event.stopImmediatePropagation();
  },
  true,
);

// ── Events (main → renderer) ────────────────────────────────────────────────

/** Every static channel main sends; `on` refuses any other. */
const STATIC_EVENTS = [
  'accounts:changed',
  'agent:scratchpadChanged',
  'conversation:changed',
  'conversation:dock',
  'conversation:live',
  'app:focusTask',
  'app:openPr',
  'app:frameKey',
  'app:orchestratorAccessRequest',
  'app:orchestratorAccessRequestEnded',
  'app:runCommand',
  'app:showFile',
  'app:toast',
  'autoUpdate:status',
  'claude:billing',
  'claudeUpdate:state',
  'devMemory:requestReport',
  'diffComments:changed',
  'drawerTabs:changed',
  'editor:pagesStopped',
  'editor:pageSaid',
  'editor:treeChanged',
  'git:commitEvent',
  'git:statusChanged',
  'levels:changed',
  'links:incoming',
  'lsp:diagnostics',
  'lsp:statusChanged',
  'memory:changed',
  'memory:newCount',
  'ports:configChanged',
  'ports:liveness',
  'ports:restartRequested',
  'pr:linkedChanged',
  'project:changed',
  'pty:activity',
  'pty:remoteControlChanged',
  'pty:remoteControlNotice',
  'pty:statusLine',
  'scaffold:exit',
  'service:changed',
  'service:focusTab',
  'session:list',
  'systemHealth:alert',
  'settings:values',
  'systemHealth:snapshot',
  'task:changed',
  'task:noticeHeld',
  'tokenStats:totals',
  'usage:limit',
  'usage:rateLimits',
  'wizard:dismiss',
  'wizard:migrated',
  'wizard:show',
] as const satisfies readonly MainEvent[];
/** The per-id channel families. */
const EVENT_PREFIXES = ['pty:data:', 'pty:exit:'] as const;

type Listed = (typeof STATIC_EVENTS)[number] | `${(typeof EVENT_PREFIXES)[number]}${string}`;
/** Fails to compile when MainEvents has a channel the lists above leave out. */
const _complete: [MainEvent] extends [Listed] ? true : never = true;
void _complete;

const staticEvents: ReadonlySet<string> = new Set(STATIC_EVENTS);
const isEvent = (channel: string): boolean =>
  staticEvents.has(channel) || EVENT_PREFIXES.some((prefix) => channel.startsWith(prefix));

/**
 * Subscribe to a channel main sends; returns the unsubscribe. The renderer
 * hands the channel over at run time, so one that main never sends is refused.
 */
function on<K extends MainEvent>(
  channel: K,
  handler: (...args: EventArgs<K>) => void,
): Unsubscribe {
  if (!isEvent(channel)) throw new Error(`Not a channel main sends: ${String(channel)}`);
  const listener = (_event: Electron.IpcRendererEvent, ...args: unknown[]) =>
    (handler as (...payload: unknown[]) => void)(...args);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

/** Answered here, without asking main (`LocalBridge`, src/types/electron-api.d.ts). */
const local = {
  getHomeDir: () => process.env.HOME ?? process.env.USERPROFILE ?? '',
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('electronAPI', {
  ...local,
  invoke,
  send,
  on,
});
