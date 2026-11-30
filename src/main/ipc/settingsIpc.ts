import { Notification, nativeTheme } from 'electron';
import { z } from 'zod';
import type { MainSettings } from '@shared/mainSettings';
import { taskEffortSchema } from '@shared/schemas/task';
import { MEMORY_WARNING_MAX_GB, MEMORY_WARNING_MIN_GB } from '@shared/systemHealth';
import { setClaudeEnvVars, setDefaultEffort, setSyncShellEnv } from '@main/services/claude';
import { systemHealthService } from '@main/services/health';
import {
  setAppIsDark,
  setCommitAttribution,
  setDesktopNotification,
  setStopSessionsOnQuit,
} from '@main/services/session';
import type { AppControlPort } from './appIpc';
import { on } from './handle';

interface Setting<T> {
  schema: z.ZodType<T>;
  apply: (value: T) => void | Promise<void>;
}

/** One row per setting, so a new key fails to compile until it has both. */
type SettingsTable = { [K in keyof MainSettings]: Setting<MainSettings[K]> };

function settingsTable(control: Pick<AppControlPort, 'setOrchestratorAccess'>): SettingsTable {
  return {
    desktopNotification: {
      schema: z.boolean(),
      apply: (enabled) => {
        setDesktopNotification({ enabled });
        // As it turns on, so macOS asks for permission.
        if (enabled) new Notification({ title: 'Dash', body: 'Notifications enabled!' }).show();
      },
    },
    commitAttribution: {
      schema: z.string().nullable(),
      apply: (value) => setCommitAttribution(value ?? undefined),
    },
    claudeEnvVars: { schema: z.record(z.string(), z.string()), apply: setClaudeEnvVars },
    syncShellEnv: { schema: z.boolean(), apply: setSyncShellEnv },
    defaultEffort: { schema: taskEffortSchema.nullable(), apply: setDefaultEffort },
    stopSessionsOnQuit: { schema: z.boolean(), apply: setStopSessionsOnQuit },
    isDark: { schema: z.boolean(), apply: setAppIsDark },
    themeSource: {
      schema: z.enum(['system', 'light', 'dark']),
      apply: (source) => {
        nativeTheme.themeSource = source;
      },
    },
    orchestratorAccess: {
      schema: z.boolean(),
      apply: (enabled) => control.setOrchestratorAccess(enabled),
    },
    systemHealth: {
      schema: z.object({
        alerts: z.boolean(),
        indicator: z.boolean(),
        thresholdGb: z.number().min(MEMORY_WARNING_MIN_GB).max(MEMORY_WARNING_MAX_GB),
      }),
      apply: (config) => systemHealthService.configure(config),
    },
  };
}

/** The settings main acts on, as the renderer pushes them. */
export function registerSettingsIpc(control: Pick<AppControlPort, 'setOrchestratorAccess'>): void {
  const table = settingsTable(control);
  const shape = Object.fromEntries(
    Object.entries(table).map(([key, setting]) => [key, setting.schema]),
  ) as { [K in keyof MainSettings]: SettingsTable[K]['schema'] };

  // Each key on its own: one service failing leaves the rest applied.
  const apply = async <K extends keyof MainSettings>(key: K, value: MainSettings[K]) => {
    try {
      await table[key].apply(value);
    } catch (err) {
      console.error(`[settings:push] ${key} failed:`, err);
    }
  };

  on('settings:push', [z.object(shape).partial()], (_event, patch) => {
    for (const key of Object.keys(patch) as (keyof MainSettings)[]) {
      const value = patch[key];
      if (value !== undefined) void apply(key, value);
    }
  });
}
