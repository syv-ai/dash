/**
 * Settings main acts on: pushed to main once at boot and once per change,
 * from one subscription. Auto-update is the one main owns (its file is the
 * source of truth): read first, and a local toggle made before that read
 * lands wins and is pushed once (`createMainBackedSetting`, race #4).
 */
import { caught } from '@shared/caught';
import { defaultEffortFrom } from '@shared/effort';
import type { MainSettings } from '@shared/mainSettings';
import { ipc, onSelect, request, shallowEqual, type Unsubscribe } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';

type Settings = ReturnType<typeof useSettings.getState>;

/** Every key main reads but `isDark`, which `themeSync` pushes with the look. */
type SyncedKey = Exclude<keyof MainSettings, 'isDark'>;

/** One patch, each key with its own value type (a computed key widens to string). */
const patchOf = <K extends keyof MainSettings>(key: K, value: MainSettings[K]) =>
  ({ [key]: value }) as Pick<MainSettings, K>;

/** How each setting main reads comes from the store; compared shallowly, so an
 *  object's fields are what count. One key per push: a malformed value drops only its own. */
const SYNCED: { [K in SyncedKey]: (s: Settings) => MainSettings[K] } = {
  desktopNotification: (s) => s.desktopNotification,
  // null, not undefined: a patch reads an undefined key as absent.
  commitAttribution: (s) => s.commitAttribution ?? null,
  syncShellEnv: (s) => s.syncShellEnv,
  // A task with no effort of its own starts with it (`--effort`).
  defaultEffort: (s) => defaultEffortFrom(s.effortLevel),
  // Read in main's before-quit handler.
  stopSessionsOnQuit: (s) => s.stopSessionsOnQuit,
  // How a session starts and what its pane is differ by it.
  showConversation: (s) => s.showConversation,
  // Native chrome (menus, dialogs, scrollbars) follows the theme; under
  // System, Chromium's prefers-color-scheme then follows the OS.
  themeSource: (s) => s.theme,
  // Gates the control API's orchestrator caller.
  orchestratorAccess: (s) => s.orchestratorAccess,
  // Gates the orchestrator task's control-API calls.
  orchestratorEnabled: (s) => s.orchestratorEnabled,
  // The orchestrator's --append-system-prompt, read as its session starts.
  orchestratorPrompt: (s) => s.orchestratorPrompt,
  claudeEnvVars: (s) => s.customClaudeEnvVars,
  // Settings → Performance's Memory, for main's SystemHealthService.
  systemHealth: (s) => ({
    alerts: s.memoryWarning,
    indicator: s.systemHealthIcon,
    thresholdGb: s.memoryWarningGb,
  }),
  commandPriority: (s) => s.commandPriority,
  // Main fails closed (opens no link without asking) until this first push.
  links: (s) => s.links,
};

const syncOne = <K extends SyncedKey>(key: K): Unsubscribe =>
  onSelect(useSettings, SYNCED[key], (value) => ipc().send('settings:push', patchOf(key, value)), {
    immediate: true,
    equals: shallowEqual,
  });

/** Push each setting now, then each one that changes; returns the unsubscribe. */
export function syncSettings(): Unsubscribe {
  const offs = (Object.keys(SYNCED) as SyncedKey[]).map(syncOne);
  return () => offs.forEach((off) => off());
}

interface MainBackedSetting<T> {
  /** Main's value; undefined when it has none. */
  read: () => Promise<T | undefined>;
  write: (value: T) => void;
  select: (s: Settings) => T;
  /** Put main's value in the store. */
  apply: (value: T) => void;
}

/**
 * A setting main owns. Nothing is pushed until main's value is read (or the
 * read fails); a change made here meanwhile wins and is pushed once.
 */
function createMainBackedSetting<T>({
  read,
  write,
  select,
  apply,
}: MainBackedSetting<T>): Unsubscribe {
  let hydrated = false;
  let dirty = false;
  let applying = false;
  let stopped = false;
  const off = onSelect(useSettings, select, (value) => {
    if (applying) return;
    if (hydrated) write(value);
    else dirty = true;
  });
  const readOrNone = read().catch((error: unknown) => {
    // Main could not say: carry on as if it has none, so changes here still reach it.
    caught('settings.read', error, 'a main-backed setting was not read');
    return undefined;
  });
  void readOrNone.then((stored) => {
    if (stopped) return;
    hydrated = true;
    if (dirty) {
      write(select(useSettings.getState()));
      return;
    }
    if (stored === undefined) return;
    applying = true;
    try {
      apply(stored);
    } finally {
      applying = false;
    }
  });
  return () => {
    stopped = true;
    off();
  };
}

/** Auto-update: main's file is the source of truth. */
export function syncAutoUpdate(): Unsubscribe {
  return createMainBackedSetting<boolean>({
    read: () => request('autoUpdate:getEnabled'),
    write: (value) => void ipc().invoke('autoUpdate:setEnabled', value),
    select: (s) => s.autoUpdateEnabled,
    apply: (value) => useSettings.getState().setAutoUpdateEnabled(value),
  });
}
