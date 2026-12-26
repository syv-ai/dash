import type { CommandPriority } from './commandPriority';
import type { TaskEffort } from './effort';
import type { LinkSettings } from './links';
import type { SystemHealthConfig } from './systemHealth';

/**
 * Every setting main acts on, keyed by what main does with it. The renderer
 * owns them and pushes one key per `settings:push`, so a malformed value drops
 * only its own setting.
 */
export interface MainSettings {
  desktopNotification: boolean;
  /** null: Dash's default attribution; '': none. Not undefined, which a patch reads as absent. */
  commitAttribution: string | null;
  claudeEnvVars: Record<string, string>;
  syncShellEnv: boolean;
  /** Settings → Claude's Effort, Ultracode included, as the default `--effort` (null: none). */
  defaultEffort: TaskEffort | null;
  /** `claude stop` every task session when Dash quits (default: sessions live on). */
  stopSessionsOnQuit: boolean;
  /** Settings → Claude's Conversation: sessions show as conversations in place of their terminals. */
  showConversation: boolean;
  /** Dash's resolved theme, for sessions started with no pane (the control API). */
  isDark: boolean;
  /** Settings → Appearance as Electron's `nativeTheme.themeSource`: native chrome
   *  follows it, and under System so does prefers-color-scheme. */
  themeSource: 'system' | 'light' | 'dark';
  /** "Let other agents control Dash": gates orchestrator calls to the control API. */
  orchestratorAccess: boolean;
  /** Dash's own orchestrator task: off, its control-API calls are refused. */
  orchestratorEnabled: boolean;
  /** The orchestrator's role, its `--append-system-prompt`: null for Dash's own, '' for none. */
  orchestratorPrompt: string | null;
  systemHealth: SystemHealthConfig;
  /** Settings → Performance: whether tasks' Bash commands give way to the person's apps (macOS). */
  commandPriority: CommandPriority;
  /** Settings › Links: the link types the person added or stopped being asked about. */
  links: LinkSettings;
}

/** What one `settings:push` carries: any subset of the settings. */
export type MainSettingsPatch = Partial<MainSettings>;
