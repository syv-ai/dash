import { nativeTheme } from 'electron';
import type { z } from 'zod';
import { caught } from '@shared/caught';
import type { MainSettings } from '@shared/mainSettings';
import { mainSettingSchemas, settingsContract } from '@shared/ipc/contracts';
import {
  hookServer,
  setClaudeEnvVars,
  setDefaultEffort,
  setSyncShellEnv,
} from '@main/services/claude';
import { notifyDesktop } from '@main/utils/appWindow';
import { systemHealthService } from '@main/services/health';
import {
  commandPriorityService,
  sessionRollover,
  taskSessionService,
} from '@main/services/session';
import type { ControlPort, ConversationsPort, LinksPort } from './ports';
import { implement } from './implement';

/** How main applies each setting, so a new key fails to compile until it has a row. */
type SettingsTable = {
  [K in keyof MainSettings]: (value: MainSettings[K]) => void | Promise<void>;
};

/** What the settings reach beyond the services: ports main.ts sets. */
interface SettingsPorts {
  control: Pick<ControlPort, 'setOrchestratorAccess' | 'setOrchestratorEnabled'>;
  links: Pick<LinksPort, 'setSettings'>;
  conversations: ConversationsPort;
}

function settingsTable({ control, links, conversations }: SettingsPorts): SettingsTable {
  return {
    desktopNotification: (enabled) => {
      hookServer.setDesktopNotification({ enabled });
      // As notifications turn on, so macOS asks for permission.
      if (enabled) notifyDesktop({ title: 'Dash', body: 'Notifications enabled!' });
    },
    commitAttribution: (value) => taskSessionService.setCommitAttribution(value ?? undefined),
    claudeEnvVars: setClaudeEnvVars,
    syncShellEnv: setSyncShellEnv,
    defaultEffort: setDefaultEffort,
    stopSessionsOnQuit: (enabled) => taskSessionService.setStopOnQuit(enabled),
    showConversation: (shown) => {
      taskSessionService.setConversations(shown);
      void sessionRollover.check();
      if (shown) conversations.reopenAll();
    },
    isDark: (isDark) => taskSessionService.setAppIsDark(isDark),
    themeSource: (source) => {
      nativeTheme.themeSource = source;
    },
    orchestratorAccess: (enabled) => control.setOrchestratorAccess(enabled),
    orchestratorEnabled: (enabled) => control.setOrchestratorEnabled(enabled),
    orchestratorPrompt: (text) => taskSessionService.setOrchestratorPrompt(text),
    systemHealth: (config) => systemHealthService.configure(config),
    commandPriority: (priority) => commandPriorityService.set(priority),
    links: (raw) => links.setSettings(raw),
  };
}

/** The settings main acts on, as the renderer pushes them. */
export function registerSettingsIpc(ports: SettingsPorts): void {
  const table = settingsTable(ports);
  const schemas: { [K in keyof MainSettings]: z.ZodType<MainSettings[K]> } = mainSettingSchemas;

  // Each value is parsed by its own schema, so a malformed key drops only itself.
  const apply = async <K extends keyof MainSettings>(key: K, raw: unknown) => {
    const parsed = schemas[key].safeParse(raw);
    if (!parsed.success) {
      caught('settingsIpc.parse', parsed.error, `${key} was dropped`);
      return;
    }
    try {
      await table[key](parsed.data);
    } catch (err) {
      caught('settingsIpc.push', err, `${key} was not applied`);
    }
  };

  implement(settingsContract, {
    'settings:push': (_event, patch) => {
      for (const key of Object.keys(patch) as (keyof MainSettings)[]) {
        if (patch[key] !== undefined) void apply(key, patch[key]);
      }
    },
  });
}
