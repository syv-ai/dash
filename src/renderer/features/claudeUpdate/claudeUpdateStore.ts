import { create } from 'zustand';
import type { ClaudeUpdateMode, ClaudeUpdateState } from '@shared/types';
import { ipc, toast } from '@renderer/platform';

interface ClaudeUpdateStore {
  /** Live sessions on an older Claude Code than the installed one, and any
   *  restart onto it in progress; null before main has answered. */
  state: ClaudeUpdateState | null;
  /** Restart the outdated sessions on the installed Claude Code, now or once every task is done. */
  restart: (mode: ClaudeUpdateMode) => Promise<void>;
  cancel: () => Promise<void>;
}

/** `claudeUpdateModule` (module.ts) fills `state` from main. */
export const useClaudeUpdate = create<ClaudeUpdateStore>(() => ({
  state: null,

  restart: async (mode) => {
    const resp = await ipc().claudeUpdateRestart(mode);
    if (!resp.success) toast.error(resp.error ?? 'Could not restart the sessions');
  },

  cancel: async () => {
    const resp = await ipc().claudeUpdateCancel();
    if (!resp.success) toast.error(resp.error ?? 'Could not cancel the restart');
  },
}));
