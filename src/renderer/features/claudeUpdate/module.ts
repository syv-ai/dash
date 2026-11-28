import { CircleArrowUp } from 'lucide-react';
import type { ClaudeUpdateState } from '@shared/types';
import { onSelect, toast, type StoreModule } from '@renderer/platform';
import { useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';

/**
 * The Claude Code update flow's toast: the first time sessions lag behind a
 * newly installed version, once per version per run (the sidebar icon stays
 * after it goes), and not while a restart is under way. Its action opens the
 * restart dialog (`ClaudeUpdateHost`).
 */
export const claudeUpdateModule: StoreModule = {
  name: 'claudeUpdate',
  after: ['runtime'],
  init({ add }) {
    let toasted: string | null = null;
    const offer = (state: ClaudeUpdateState | null) => {
      const version = state?.installedVersion ?? null;
      if (!state || !version || state.outdated.length === 0) return;
      if (state.restart.phase !== 'none' || toasted === version) return;
      toasted = version;
      toast.offer(`Claude Code ${version} is installed`, {
        icon: CircleArrowUp,
        key: `claude-update:${version}`,
        topic: 'updates',
        action: { label: 'Restart…', onClick: () => useUi.getState().setClaudeUpdateOpen(true) },
      });
    };
    add(onSelect(useRuntime, (s) => s.claudeUpdate, offer, { immediate: true }));
  },
};
