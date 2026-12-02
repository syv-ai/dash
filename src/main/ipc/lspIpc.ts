/**
 * Language servers over IPC (main owns the processes; see `src/main/lsp/`).
 *
 * - lsp:open: `worktree` is a live task's path, `uri` a file:// URI inside it;
 *   the server is picked by extension, null when none handles the file.
 * - lsp:request: URIs in the result come back in the worktree's form (servers
 *   see its realpath). Fails CANCELLED, UNAVAILABLE (server missing or failed)
 *   or NOT_FOUND (`uri` not open).
 * - lsp:change / lsp:close / lsp:cancel are ordered after a preceding lsp:open;
 *   a change's version strictly increases.
 * - lsp:diagnostics goes to the renderer that opened `uri`: drop it when its
 *   `version` is older than the model's. lsp:statusChanged goes to every window.
 *
 * A renderer's documents close when it reloads or goes away.
 */
import { handle, on } from './handle';
import * as path from 'path';
import { type WebContents } from 'electron';
import { z } from 'zod';
import { URI } from 'vscode-uri';
import { LSP_REQUEST_METHODS, type LspStatusEvent } from '@shared/lsp';
import { IpcError } from './validate';
import { resolveInsideCwd } from '@main/services/editor';
import { DatabaseService } from '@main/db';
import { languageServers } from '@main/lsp';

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
const worktree = z.string().refine((p) => path.isAbsolute(p), 'must be an absolute path');

export const lspOpenSchema = z.object({ worktree, uri: fileUri, version, text: z.string() });
export const lspChangeSchema = z.object({ uri: fileUri, version, text: z.string() });
export const lspCloseSchema = z.object({ uri: fileUri });
export const lspRequestSchema = z.object({
  uri: fileUri,
  method: z.enum(LSP_REQUEST_METHODS),
  params: z.record(z.string(), z.unknown()),
  requestId,
});
export const lspCancelSchema = z.object({ requestId });
export const lspStatusSchema = z.object({ worktree });

/** `worktree` must be a live (unarchived) task's folder, and `uri` a file inside it. */
function assertInsideTask(channel: string, args: { worktree: string; uri: string }): void {
  // Any live task there: tasks with no branch share a folder.
  if (!DatabaseService.getTasksByPath(args.worktree).some((t) => !t.archivedAt)) {
    throw new IpcError(
      `Invalid IPC arguments for ${channel}: not a live task's worktree`,
      'VALIDATION',
    );
  }
  try {
    resolveInsideCwd(args.worktree, URI.parse(args.uri).fsPath);
  } catch {
    throw new IpcError(
      `Invalid IPC arguments for ${channel}: uri is outside the worktree`,
      'VALIDATION',
    );
  }
}

const watchedOwners = new Set<number>();

/** Close an owner's documents once it reloads or is destroyed. */
function watchOwner(sender: WebContents): void {
  const id = sender.id;
  if (watchedOwners.has(id)) return;
  watchedOwners.add(id);
  sender.on('did-navigate', () => languageServers.closeOwner(id));
  sender.once('destroyed', () => {
    watchedOwners.delete(id);
    languageServers.closeOwner(id);
  });
}

function logDropped(channel: string, err: unknown): void {
  console.warn(`[ipc] ${channel}:`, err instanceof Error ? err.message : err);
}

export function registerLspIpc(): void {
  handle('lsp:open', [lspOpenSchema], (event, args) => {
    assertInsideTask('lsp:open', args);
    watchOwner(event.sender);
    return { success: true, data: languageServers.open(event.sender.id, args) };
  });

  handle('lsp:request', [lspRequestSchema], async (event, args) => {
    return { success: true, data: await languageServers.request(event.sender.id, args) };
  });

  handle('lsp:status', [lspStatusSchema], (_event, args) => {
    const data: LspStatusEvent = {
      worktree: args.worktree,
      servers: languageServers.status(args.worktree),
    };
    return { success: true, data };
  });

  on('lsp:change', [lspChangeSchema], (_event, args) => {
    try {
      languageServers.change(args);
    } catch (err) {
      logDropped('lsp:change', err);
    }
  });

  on('lsp:close', [lspCloseSchema], (_event, args) => languageServers.close(args.uri));

  on('lsp:cancel', [lspCancelSchema], (event, args) =>
    languageServers.cancel(event.sender.id, args.requestId),
  );
}
