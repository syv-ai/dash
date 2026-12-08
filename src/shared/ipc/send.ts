import type { PortsViewToMain } from '../portsWizardProtocol';
import type { MainSettingsPatch } from '../mainSettings';
import type { DevMemoryEvent, RendererMemoryReport } from '../devMemory';
import type { AppMenuModel } from '../appMenu';

/**
 * Every channel the renderer sends main without awaiting an answer: the bridge
 * method that sends it and the arguments, which cross IPC unchanged.
 */
export interface SendMap {
  'app:clipboardWriteText': { method: 'clipboardWriteText'; args: [text: string] };
  /** Reveal an absolute path in the OS file manager (Finder on macOS). */
  'app:showItemInFolder': { method: 'showItemInFolder'; args: [path: string] };
  /** The person's Allow / Deny for an `app:orchestratorAccessRequest`. */
  'app:orchestratorAccessAnswer': {
    method: 'answerOrchestratorAccess';
    args: [answer: { id: string; allowed: boolean }];
  };
  /** The app menu's command items, whenever a command or its key changes. */
  'app:setMenu': { method: 'setMenu'; args: [menu: AppMenuModel] };
  /** Close the sender's window (the Close window command). */
  'app:closeWindow': { method: 'closeWindow'; args: [] };
  /** One setting main acts on, as the renderer changes it (`MainSettings`). */
  'settings:push': { method: 'pushSettings'; args: [patch: MainSettingsPatch] };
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
  /** Wizard toast channel: main pushes screen state, renderer sends choices back. */
  'wizard:message': {
    method: 'wizardMessage';
    args: [p: { featureId: string; taskId: string; msg: PortsViewToMain }];
  };
  /** Dev runs only: the renderer's figures for the memory log, once a minute. */
  'devMemory:report': { method: 'devMemoryReport'; args: [report: RendererMemoryReport] };
  /** Dev runs only: a renderer event for the memory log. */
  'devMemory:event': { method: 'devMemoryEvent'; args: [event: DevMemoryEvent] };
}

export type SendChannel = keyof SendMap;
