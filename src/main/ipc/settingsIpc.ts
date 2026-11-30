import { Notification, nativeTheme } from 'electron';
import { z } from 'zod';
import type { LinkSettings } from '@shared/links';
import type { MainSettings, MainSettingsPatch } from '@shared/mainSettings';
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
import type { ControlPort, LinksPort } from './ports';
import { on } from './handle';

interface Setting<T> {
  schema: z.ZodType<T>;
  apply: (value: T) => void | Promise<void>;
}

/** One row per setting, so a new key fails to compile until it has both. */
type SettingsTable = { [K in keyof MainSettings]: Setting<MainSettings[K]> };

/** As notifications turn on, so macOS asks for permission. */
function showTestNotification(): void {
  try {
    new Notification({ title: 'Dash', body: 'Notifications enabled!' }).show();
  } catch (err) {
    console.error('[settings:push] test notification failed (permission denied?):', err);
  }
}

/** What the settings reach beyond the services: ports main.ts sets. */
interface SettingsPorts {
  control: Pick<ControlPort, 'setOrchestratorAccess'>;
  links: Pick<LinksPort, 'setSettings'>;
}

function settingsTable({ control, links }: SettingsPorts): SettingsTable {
  return {
    desktopNotification: {
      schema: z.boolean(),
      apply: (enabled) => {
        setDesktopNotification({ enabled });
        if (enabled) showTestNotification();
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
    links: {
      // Any object: the opener's sanitiser is the one rule, and drops an entry it
      // refuses rather than the whole setting.
      schema: z.custom<LinkSettings>(
        (raw) => typeof raw === 'object' && raw !== null && !Array.isArray(raw),
        'not an object',
      ),
      apply: (raw) => links.setSettings(raw),
    },
  };
}

/** The settings main acts on, as the renderer pushes them. */
export function registerSettingsIpc(ports: SettingsPorts): void {
  const table = settingsTable(ports);
  // Only the patch's shape is checked as one (unknown keys dropped); each value
  // is parsed by its own row below, so a malformed key drops only itself.
  const wire = z
    .object(Object.fromEntries(Object.keys(table).map((key) => [key, z.unknown()])))
    .partial() as z.ZodType<MainSettingsPatch>;

  const apply = async <K extends keyof MainSettings>(key: K, raw: unknown) => {
    const parsed = table[key].schema.safeParse(raw);
    if (!parsed.success) {
      console.error(`[settings:push] dropping ${key}: ${z.prettifyError(parsed.error)}`);
      return;
    }
    try {
      await table[key].apply(parsed.data);
    } catch (err) {
      console.error(`[settings:push] ${key} failed:`, err);
    }
  };

  on('settings:push', [wire], (_event, patch) => {
    for (const key of Object.keys(patch) as (keyof MainSettings)[]) {
      if (patch[key] !== undefined) void apply(key, patch[key]);
    }
  });
}
