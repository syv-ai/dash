import { create } from 'zustand';
import type { LspServerStatus, LspStatusEvent } from '@shared/lsp';
import { bus, createWatch, ipc, useWatch } from '@renderer/platform';

interface LspStatusState {
  /** Per worktree path, the language servers main runs for it. */
  byWorktree: Record<string, LspServerStatus[]>;
  apply(event: LspStatusEvent): void;
}

export const useLspStatus = create<LspStatusState>((set) => ({
  byWorktree: {},
  apply: (event) =>
    set((s) => ({ byWorktree: { ...s.byWorktree, [event.worktree]: event.servers } })),
}));

/** Follow main's status pushes (once, for the window's lifetime). */
export function startLspStatusFeed(): () => void {
  return bus.on('lsp:statusChanged', (event) => useLspStatus.getState().apply(event));
}

/** Ask main for a worktree's servers (a push only comes on a change). */
async function refreshLspStatus(worktree: string): Promise<void> {
  const resp = await ipc().invoke('lsp:status', { worktree });
  if (resp.success && resp.data) useLspStatus.getState().apply(resp.data);
}

/** Someone shows a worktree's servers: the first asks main for them, as the
 *  pushes only follow from there. Nothing to stop. */
const lspStatusShown = createWatch<string>({
  key: (worktree) => worktree,
  start: (worktree) => void refreshLspStatus(worktree),
});

/** Hold `worktree`'s status shown while mounted (null: none). */
export function useLspStatusShown(worktree: string | null): void {
  useWatch(lspStatusShown, worktree);
}
