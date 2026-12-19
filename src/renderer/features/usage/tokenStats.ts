import { create } from 'zustand';
import type { TokenStatsRollup } from '@shared/tokenStats';
import { bus, createGeneration, ipc, onSelect, type StoreModule } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';

interface TokenStats {
  /** Every task's tokens, archived projects' too (whose tasks the renderer
   *  doesn't hold), so main sums them rather than `tokenRollup`. */
  global: TokenStatsRollup;
}

export const useTokenStats = create<TokenStats>(() => ({
  global: { totalTokens: 0, totalCostUsd: 0, taskCount: 0 },
}));

/** Main's global token sum: read now, on each task's recompute, task change and project list change; the latest read wins. */
export const tokenStatsModule: StoreModule = {
  name: 'tokenStats',
  after: ['projects'],
  init({ add }) {
    const reads = createGeneration();
    add(reads.end);
    const refresh = async () => {
      const token = reads.begin();
      const resp = await ipc().invoke('tokenStats:getGlobal');
      if (token.current && resp.success && resp.data) useTokenStats.setState({ global: resp.data });
    };
    add(bus.on('tokenStats:totals', () => void refresh()));
    // A deleted task leaves the project list as it was, but not the sum.
    add(bus.on('task:changed', () => void refresh()));
    add(
      onSelect(
        useProjects,
        (s) => s.projects,
        () => void refresh(),
        { immediate: true },
      ),
    );
  },
};
