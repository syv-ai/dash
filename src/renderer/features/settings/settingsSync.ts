/**
 * Settings main acts on: pushed to main once at boot and once per change,
 * from one subscription. Auto-update is the one main owns (its file is the
 * source of truth): read first, and a local toggle made before that read
 * lands wins and is pushed once (`createMainBackedSetting`, race #4).
 */
import { defaultEffortFrom } from '@shared/effort';
import { ipc, onSelect, shallowEqual, type Unsubscribe } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';

type Settings = ReturnType<typeof useSettings.getState>;

export interface SyncedSetting {
  /** The value main gets; compared shallowly, so a tuple of fields works. */
  select: (s: Settings) => unknown;
  push: (value: never) => void;
}

const synced = <T>(select: (s: Settings) => T, push: (value: T) => void): SyncedSetting => ({
  select,
  push: push as (value: never) => void,
});

/** Every setting main reads, and how it gets it. */
export const SYNCED: readonly SyncedSetting[] = [
  synced(
    (s) => s.desktopNotification,
    (enabled) => ipc().setDesktopNotification({ enabled }),
  ),
  synced(
    (s) => s.commitAttribution,
    (value) => ipc().setCommitAttribution(value),
  ),
  synced(
    (s) => s.syncShellEnv,
    (value) => ipc().setSyncShellEnv(value),
  ),
  // A task with no effort of its own starts with it (`--effort`).
  synced(
    (s) => s.effortLevel,
    (level) => ipc().setDefaultEffort(defaultEffortFrom(level)),
  ),
  // Read in main's before-quit handler.
  synced(
    (s) => s.stopSessionsOnQuit,
    (value) => ipc().setStopSessionsOnQuit(value),
  ),
  // Native chrome (menus, dialogs, scrollbars) follows the theme; under
  // System, Chromium's prefers-color-scheme then follows the OS.
  synced(
    (s) => s.theme,
    (theme) => ipc().setThemeSource(theme),
  ),
  // Gates the control API's orchestrator caller.
  synced(
    (s) => s.orchestratorAccess,
    (value) => ipc().setOrchestratorAccess(value),
  ),
  synced(
    (s) => s.customClaudeEnvVars,
    (vars) => ipc().setClaudeEnvVars({ ...vars }),
  ),
  // Settings → System health, for main's SystemHealthService.
  synced(
    (s) => [s.memoryWarning, s.systemHealthIcon, s.memoryWarningGb] as const,
    ([alerts, indicator, thresholdGb]) =>
      ipc().systemHealthConfigure({ alerts, indicator, thresholdGb }),
  ),
];

/** Push each setting now, then each one that changes; returns the unsubscribe. */
export function syncSettings(table: readonly SyncedSetting[] = SYNCED): Unsubscribe {
  const offs = table.map((entry) =>
    onSelect(useSettings, entry.select, (value) => entry.push(value as never), {
      immediate: true,
      equals: shallowEqual,
    }),
  );
  return () => offs.forEach((off) => off());
}

export interface MainBackedSetting<T> {
  /** Main's value; undefined when it has none. */
  read: () => Promise<T | undefined>;
  write: (value: T) => void;
  select: (s: Settings) => T;
  /** Put main's value in the store. */
  apply: (value: T) => void;
}

/**
 * A setting main owns. Nothing is pushed until main's value is read (or the
 * read fails); then main's value is applied, unless the setting changed here
 * meanwhile: that change wins and is pushed once. After that, each change is
 * pushed.
 */
export function createMainBackedSetting<T>({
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
    console.warn('[settings] could not read a main-backed setting', error);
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
    read: async () => {
      const res = await ipc().autoUpdateGetEnabled();
      return res.success && typeof res.data === 'boolean' ? res.data : undefined;
    },
    write: (value) => void ipc().autoUpdateSetEnabled(value),
    select: (s) => s.autoUpdateEnabled,
    apply: (value) => useSettings.getState().setAutoUpdateEnabled(value),
  });
}

/** The stored IDE, or auto when it is no longer installed (an uninstalled IDE would 404). */
export function preferredIdeAfterDetect(
  current: string,
  detected: ReadonlyArray<{ id: string }>,
): string {
  if (current === 'auto' || current === 'custom') return current;
  if (detected.some((d) => d.id === current)) return current;
  return 'auto';
}

/** Detect the installed IDEs once, and drop a stored choice that is gone. */
export function detectIdes(): Unsubscribe {
  let cancelled = false;
  void ipc()
    .detectAvailableIDEs()
    .then((res) => {
      if (cancelled) return;
      if (!res.success || !res.data) {
        console.warn('[openInIDE] Failed to detect available IDEs:', res.error);
        return;
      }
      const detected = res.data;
      useProjects.getState().setAvailableIDEs(detected);
      useSettings
        .getState()
        .setPreferredIDE((current) => preferredIdeAfterDetect(current, detected));
    });
  return () => {
    cancelled = true;
  };
}
