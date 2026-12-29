import { DEFAULT_COMMAND_PRIORITY, type CommandPriority } from './commandPriority';
import type { DefaultEffort } from './effort';
import { NO_LINK_SETTINGS, type LinkSettings } from './links';
import { memoryWarningDefaultGb } from './systemHealth';
import type { TaskEnvChange } from './taskEnv';

/**
 * Every setting main acts on. Main stores them (`services/settings`) and is the
 * only one that writes them, so they hold with no window; a window shows main's
 * and asks for changes. A key added here fails to compile until it has a default
 * (below), a schema (`schemas/mainSettings`) and what main does with it
 * (`main/applySettings`).
 */
export interface MainSettings {
  desktopNotification: boolean;
  /** null: Dash's default attribution; '': none. */
  commitAttribution: string | null;
  /** Every session's env vars, over the shell's; a task's own win. Encrypted where main stores them:
   *  null for one this build can't decrypt, which no session starts without, and in a change keeps it. */
  customClaudeEnvVars: TaskEnvChange;
  syncShellEnv: boolean;
  /** Settings → Claude's Effort, Ultracode included: what a task that sets none runs at (`defaultEffortFrom`). */
  effortLevel: DefaultEffort;
  /** `claude stop` every task session when Dash quits. Off: sessions keep
   *  running under Claude Code's supervisor and resume on the next attach. */
  stopSessionsOnQuit: boolean;
  /** A task's session as a conversation in place of its terminal; opt-in while it is new. */
  showConversation: boolean;
  /** "Let other agents control Dash": gates orchestrator calls to the control API. */
  orchestratorAccess: boolean;
  /** Dash's own orchestrator session, at the foot of the sidebar: off, its control-API calls are refused. */
  orchestratorEnabled: boolean;
  /** The orchestrator's role, its `--append-system-prompt`: null for Dash's own
   *  (`DEFAULT_ORCHESTRATOR_PROMPT`), '' for none. */
  orchestratorPrompt: string | null;
  /** Warn when Dash and its sessions use more memory than `memoryWarningGb`,
   *  or the OS reports memory pressure (SystemHealthService). */
  memoryWarning: boolean;
  /** The memory warning's and the health icon's threshold in GB (clampMemoryWarningGb). */
  memoryWarningGb: number;
  /** The health icon beside Settings, coloured by `healthLevel`. */
  systemHealthIcon: boolean;
  /** Whether tasks' Bash commands give way to the person's own apps (macOS). */
  commandPriority: CommandPriority;
  /** Added link schemes and what opens without asking. */
  links: LinkSettings;
}

/** What each is until the person sets it. */
export const mainSettingDefaults = (isMac: boolean): MainSettings => ({
  desktopNotification: false,
  commitAttribution: null,
  customClaudeEnvVars: {},
  syncShellEnv: false,
  effortLevel: 'auto',
  stopSessionsOnQuit: false,
  showConversation: false,
  orchestratorAccess: false,
  orchestratorEnabled: true,
  orchestratorPrompt: null,
  memoryWarning: true,
  memoryWarningGb: memoryWarningDefaultGb(isMac),
  systemHealthIcon: true,
  commandPriority: DEFAULT_COMMAND_PRIORITY,
  links: NO_LINK_SETTINGS,
});

/** How a window looks, which is its own to say: main's native chrome and a session started with no pane follow it. */
export interface WindowLook {
  /** Dash's resolved theme, for sessions started with no pane (the control API). */
  isDark: boolean;
  /** Settings → Appearance as Electron's `nativeTheme.themeSource`: native chrome
   *  follows it, and under System so does prefers-color-scheme. */
  themeSource: 'system' | 'light' | 'dark';
}
