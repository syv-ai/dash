import type { MainSettings } from '@shared/mainSettings';
import { defaultEffortFrom } from '@shared/effort';
import {
  hookServer,
  setClaudeEnvVars,
  setCommitAttributionValue,
  setDefaultEffort,
  setSyncShellEnv,
} from '@main/services/claude';
import { systemHealthService } from '@main/services/health';
import {
  commandPriorityService,
  sessionRollover,
  taskSessionService,
} from '@main/services/session';
import { settingsService } from '@main/services/settings';
import { caughtAs } from '@shared/caught';
import { notifyDesktop } from '@main/utils/appWindow';
import type { LinkOpener } from '@main/utils/linkOpener';

/** How main applies each setting, so a new key fails to compile until it has a row. */
type SettingsTable = {
  [K in keyof MainSettings]: (value: MainSettings[K], how: { isChange: boolean }) => void;
};

/** Lazy, as the control API may have failed to load. */
const inControl = (use: (control: typeof import('@main/control')) => void) =>
  void import('@main/control').then(use).catch(caughtAs('applySettings.control', undefined));

function configureHealth(): void {
  const { memoryWarning, systemHealthIcon, memoryWarningGb } = settingsService.read();
  systemHealthService.configure({
    alerts: memoryWarning,
    indicator: systemHealthIcon,
    thresholdGb: memoryWarningGb,
  });
}

const readableEnv = (vars: MainSettings['customClaudeEnvVars']): Record<string, string> =>
  Object.fromEntries(Object.entries(vars).filter((e): e is [string, string] => e[1] !== null));

/** What the settings reach that main.ts builds, or that no other module may name. */
interface SettingsPorts {
  links: Pick<LinkOpener, 'setSettings'>;
  /** Conversations are shown again: attach what has no session. */
  reopenConversations: () => void;
}

/** Give every reader its settings, now and as each changes. After what they reach has started. */
export function applySettings({ links, reopenConversations }: SettingsPorts): void {
  const table: SettingsTable = {
    desktopNotification: (enabled, { isChange }) => {
      hookServer.setDesktopNotification({ enabled });
      // As notifications turn on, so macOS asks for permission.
      if (enabled && isChange) notifyDesktop({ title: 'Dash', body: 'Notifications enabled!' });
    },
    commitAttribution: (value, { isChange }) => {
      if (isChange) taskSessionService.setCommitAttribution(value ?? undefined);
      else setCommitAttributionValue(value ?? undefined);
    },
    // No session starts while one can't be read (TaskSessionService).
    customClaudeEnvVars: (vars) => setClaudeEnvVars(readableEnv(vars)),
    syncShellEnv: (enabled) => setSyncShellEnv(enabled),
    effortLevel: (level) => setDefaultEffort(defaultEffortFrom(level)),
    // Read in the before-quit handler.
    stopSessionsOnQuit: (enabled) => taskSessionService.setStopOnQuit(enabled),
    showConversation: (shown, { isChange }) => {
      taskSessionService.setConversations(shown);
      if (!isChange) return;
      void sessionRollover.check();
      if (shown) reopenConversations();
    },
    orchestratorAccess: (enabled) => inControl((c) => c.setOrchestratorAccess(enabled)),
    orchestratorEnabled: (enabled) => inControl((c) => c.setOrchestratorEnabled(enabled)),
    orchestratorPrompt: (text) => taskSessionService.setOrchestratorPrompt(text),
    memoryWarning: configureHealth,
    memoryWarningGb: configureHealth,
    systemHealthIcon: configureHealth,
    commandPriority: (priority) => commandPriorityService.set(priority),
    links: (settings) => links.setSettings(settings),
  };
  settingsService.start(
    (key, value, how) => table[key](value, how),
    // Not before: a session's file holds several of them, the env vars too.
    () => taskSessionService.refreshLiveSettings(),
  );
}
