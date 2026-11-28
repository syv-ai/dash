import type { TaskEffort, TerminalSnapshot } from '../types';
import type { SystemHealthConfig } from '../systemHealth';
import type { PortsTuiToMain } from '../portsTuiProtocol';

/**
 * Every channel the renderer sends main without awaiting an answer: the bridge
 * method that sends it and the arguments, which cross IPC unchanged.
 */
export interface SendMap {
  'app:clipboardWriteText': { method: 'clipboardWriteText'; args: [text: string] };
  /** Reveal an absolute path in the OS file manager (Finder on macOS). */
  'app:showItemInFolder': { method: 'showItemInFolder'; args: [path: string] };
  /** The person's Allow / Deny for an `onOrchestratorAccessRequest`. */
  'app:orchestratorAccessAnswer': {
    method: 'answerOrchestratorAccess';
    args: [answer: { id: string; allowed: boolean }];
  };
  'app:setDesktopNotification': {
    method: 'setDesktopNotification';
    args: [opts: { enabled: boolean }];
  };
  'app:setCommitAttribution': { method: 'setCommitAttribution'; args: [value: string | undefined] };
  'app:setClaudeEnvVars': { method: 'setClaudeEnvVars'; args: [vars: Record<string, string>] };
  'app:setSyncShellEnv': { method: 'setSyncShellEnv'; args: [enabled: boolean] };
  /** Settings → Claude's Effort, Ultracode included, as the default `--effort` (null: none). */
  'app:setDefaultEffort': { method: 'setDefaultEffort'; args: [effort: TaskEffort | null] };
  /** `claude stop` every task session when Dash quits (default: sessions live on). */
  'app:setStopSessionsOnQuit': { method: 'setStopSessionsOnQuit'; args: [enabled: boolean] };
  /** Dash's theme, for sessions started with no pane (the control API). */
  'app:setIsDark': { method: 'setIsDark'; args: [isDark: boolean] };
  /** Settings → Appearance's theme as Electron's `nativeTheme.themeSource`:
   *  native chrome follows it, and under System so does prefers-color-scheme. */
  'app:setThemeSource': { method: 'setThemeSource'; args: [source: 'system' | 'light' | 'dark'] };
  /** Settings "Let other agents control Dash": gates orchestrator calls to the control API. */
  'app:setOrchestratorAccess': { method: 'setOrchestratorAccess'; args: [enabled: boolean] };
  /** Full-text sync; `version` strictly increasing. Fire-and-forget. */
  'lsp:change': {
    method: 'lspChange';
    args: [args: { uri: string; version: number; text: string }];
  };
  'lsp:close': { method: 'lspClose'; args: [args: { uri: string }] };
  'lsp:cancel': { method: 'lspCancel'; args: [args: { requestId: string | number }] };
  'scaffold:start': {
    method: 'scaffoldStart';
    args: [
      args: {
        sessionId: string;
        methodId: string;
        url: string;
        parentDir: string;
        cols: number;
        rows: number;
      },
    ];
  };
  'scaffold:input': { method: 'scaffoldInput'; args: [args: { sessionId: string; data: string }] };
  'scaffold:resize': {
    method: 'scaffoldResize';
    args: [args: { sessionId: string; cols: number; rows: number }];
  };
  'scaffold:kill': { method: 'scaffoldKill'; args: [args: { sessionId: string }] };
  'pty:input': { method: 'ptyInput'; args: [args: { id: string; data: string }] };
  'pty:resize': { method: 'ptyResize'; args: [args: { id: string; cols: number; rows: number }] };
  'pty:kill': { method: 'ptyKill'; args: [id: string] };
  'pty:snapshot:save': { method: 'ptySaveSnapshot'; args: [id: string, payload: TerminalSnapshot] };
  'systemHealth:configure': { method: 'systemHealthConfigure'; args: [config: SystemHealthConfig] };
  'systemHealth:live': { method: 'systemHealthSetLive'; args: [live: boolean] };
  /** Wizard toast channel: main pushes screen state, renderer sends choices back. */
  'wizard:message': {
    method: 'wizardMessage';
    args: [p: { featureId: string; taskId: string; msg: PortsTuiToMain }];
  };
}

export type SendChannel = keyof SendMap;
