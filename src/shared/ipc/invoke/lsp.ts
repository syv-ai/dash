import type { IpcResponse } from '../../types';
import type { LspRequestMethod, LspStatusEvent } from '../../lsp';
import type { Direct } from '../contract';

/** Language servers run by main, per task worktree. */
export interface LspInvoke {
  /** Track a document and start its server; `serverId` is null when no server handles the file. */
  'lsp:open': Direct<
    'lspOpen',
    [args: { worktree: string; uri: string; version: number; text: string }],
    IpcResponse<{ serverId: string | null }>
  >;
  /** The LSP result (worktree URIs in the form `lspOpen` used). Fails with code CANCELLED, UNAVAILABLE or NOT_FOUND. */
  'lsp:request': Direct<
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
  'lsp:status': Direct<'lspStatus', [args: { worktree: string }], IpcResponse<LspStatusEvent>>;
}
