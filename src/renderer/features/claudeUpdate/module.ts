import { CircleArrowUp } from 'lucide-react';
import { caught } from '@shared/caught';
import type { ClaudeUpdateState } from '@shared/claudeUpdate';
import { bus, onSelect, snapshot, toast, type StoreModule } from '@renderer/platform';
import { useClaudeUpdate } from './claudeUpdateStore';

/**
 * Main's Claude Code update state, and its toast: once per version per run
 * when sessions lag behind a newly installed version, not while a restart is
 * under way. A failed first read waits for the next push.
 */
export const claudeUpdateModule: StoreModule = {
  name: 'claudeUpdate',
  init({ add }) {
    const receive = (state: ClaudeUpdateState) => useClaudeUpdate.setState({ state });
    add(bus.on('claudeUpdate:state', receive));
    void snapshot('claudeUpdate:state').then(receive, (err: unknown) =>
      caught('claudeUpdate.state', err, 'the first read failed'),
    );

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
        action: {
          label: 'Restart…',
          onClick: () => useClaudeUpdate.setState({ dialogOpen: true }),
        },
      });
    };
    add(onSelect(useClaudeUpdate, (s) => s.state, offer, { immediate: true }));
  },
};
