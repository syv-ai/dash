import type { IpcResponse } from '../../ipcResponse';
import type { LspRequestMethod, LspStatusEvent } from '../../lsp';
import type { Invoke } from '../contract';

/** Language servers run by main, per task worktree. */
export interface LspInvoke {
  /** Track a document and start its server; `serverId` is null when no server handles the file. */
  'lsp:open': Invoke<
    'lspOpen',
    [args: { worktree: string; uri: string; version: number; text: string }],
    IpcResponse<{ serverId: string | null }>
  >;
  /** The LSP result (worktree URIs in the form `lspOpen` used). Fails with code CANCELLED, UNAVAILABLE or NOT_FOUND. */
  'lsp:request': Invoke<
    'lspRequest',
    [
      args: {
        uri: string;
        method: LspRequestMethod;
        params: Record<string, unknown>;
        requestId: string | number;
      },
    ],
    IpcResponse<unknown>
  >;
  'lsp:status': Invoke<'lspStatus', [args: { worktree: string }], IpcResponse<LspStatusEvent>>;
}
