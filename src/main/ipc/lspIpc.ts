import { lspContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { type WebContents } from 'electron';
import { URI } from 'vscode-uri';
import { IpcError } from './validate';
import { resolveInsideCwd } from '@main/services/editor';
import { DatabaseService } from '@main/db';
import { languageServers } from '@main/lsp';
import { onPageEnd } from '@main/utils/senderWatches';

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

/** Close an owner's documents when its page ends. */
function watchOwner(sender: WebContents): void {
  const id = sender.id;
  if (watchedOwners.has(id)) return;
  watchedOwners.add(id);
  onPageEnd(sender, () => languageServers.closeOwner(id));
  sender.once('destroyed', () => watchedOwners.delete(id));
}

function logDropped(channel: string, err: unknown): void {
  console.warn(`[ipc] ${channel}:`, err instanceof Error ? err.message : err);
}

export function registerLspIpc(): void {
  implement(lspContract, {
    'lsp:open': (event, args) => {
      assertInsideTask('lsp:open', args);
      watchOwner(event.sender);
      return languageServers.open(event.sender.id, args);
    },
    'lsp:request': (event, args) => languageServers.request(event.sender.id, args),
    'lsp:status': (_event, { worktree }) => ({
      worktree,
      servers: languageServers.status(worktree),
    }),
    'lsp:change': (_event, args) => {
      try {
        languageServers.change(args);
      } catch (err) {
        logDropped('lsp:change', err);
      }
    },
    'lsp:close': (_event, { uri }) => languageServers.close(uri),
    'lsp:cancel': (event, { requestId }) => languageServers.cancel(event.sender.id, requestId),
  });
}
