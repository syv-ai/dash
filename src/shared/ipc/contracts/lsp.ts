import { z } from 'zod';
import { URI } from 'vscode-uri';
import { LSP_REQUEST_METHODS, type LspStatusEvent } from '../../lsp';
import { isAbsolutePath } from '../../paths';
import { invoke, returns, send, type DomainContract } from './define';

function isFileUri(value: string): boolean {
  try {
    return URI.parse(value, true).scheme === 'file';
  } catch {
    return false;
  }
}

const fileUri = z.string().max(4096).refine(isFileUri, 'must be a file:// URI');
const version = z.number().int().nonnegative();
const requestId = z.union([z.string().min(1).max(128), z.number().int()]).transform(String);
const worktree = z.string().refine(isAbsolutePath, 'must be an absolute path');

/**
 * Language servers, run by main per task worktree (`src/main/lsp/`). A change,
 * close or cancel is ordered after the open before it, and a change's version
 * strictly increases. `lsp:diagnostics` goes to the renderer that opened the
 * document (drop one older than the model); `lsp:statusChanged` to every
 * window. A renderer's documents close when it reloads or goes away.
 */
export const lspContract = {
  /** Track a document and start its server: `worktree` a live task's path, `uri` a file inside it; `serverId` is null when no server handles the file. */
  'lsp:open': invoke(
    [z.object({ worktree, uri: fileUri, version, text: z.string() })],
    returns<{ serverId: string | null }>(),
  ),
  /** The LSP result, its URIs in the worktree's form (servers see its realpath). Fails CANCELLED, UNAVAILABLE (the server missing or failed) or NOT_FOUND (`uri` not open). */
  'lsp:request': invoke(
    [
      z.object({
        uri: fileUri,
        method: z.enum(LSP_REQUEST_METHODS),
        params: z.record(z.string(), z.unknown()),
        requestId,
      }),
    ],
    returns<unknown>(),
  ),
  'lsp:status': invoke([z.object({ worktree })], returns<LspStatusEvent>()),
  /** The document's full text. */
  'lsp:change': send([z.object({ uri: fileUri, version, text: z.string() })]),
  'lsp:close': send([z.object({ uri: fileUri })]),
  'lsp:cancel': send([z.object({ requestId })]),
} satisfies DomainContract<'lsp'>;
