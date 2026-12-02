import { create } from 'zustand';
import type { ClaudeUpdateMode, ClaudeUpdateState } from '@shared/claudeUpdate';
import { ipc, toast, unwrap } from '@renderer/platform';

interface ClaudeUpdateStore {
  /** Live sessions on an older Claude Code than the installed one, and any
   *  restart onto it in progress; null before main has answered. */
  state: ClaudeUpdateState | null;
  /** The restart dialog shows (its toast's action, the sidebar icon). */
  dialogOpen: boolean;
  /** Restart the outdated sessions on the installed Claude Code, now or once every task is done. */
  restart: (mode: ClaudeUpdateMode) => Promise<void>;
  cancel: () => Promise<void>;
}

/** `claudeUpdateModule` (module.ts) fills `state` from main. */
export const useClaudeUpdate = create<ClaudeUpdateStore>(() => ({
  state: null,
  dialogOpen: false,

  restart: async (mode) => {
    try {
      unwrap(await ipc().claudeUpdateRestart(mode));
    } catch (e) {
      toast.failure('Could not restart the sessions', e);
    }
  },

  cancel: async () => {
    try {
      unwrap(await ipc().claudeUpdateCancel());
    } catch (e) {
      toast.failure('Could not cancel the restart', e);
    }
  },
}));
