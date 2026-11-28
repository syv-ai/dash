import { useMemo } from 'react';
import { useResource } from '@renderer/platform';
import { upstreamCommits } from './resources';

const NONE: ReadonlySet<string> = new Set();

/**
 * The checkout's commits its upstream doesn't have yet, read again when HEAD
 * moves (`gitModule`). Empty without an upstream, and never another
 * checkout's (`keepPrevious` off: one repo's worktrees share hashes).
 */
export function useUnpushedCommits(cwd: string): ReadonlySet<string> {
  const unpushed = useResource(upstreamCommits, cwd).data?.unpushed;
  return useMemo(() => (unpushed?.length ? new Set(unpushed) : NONE), [unpushed]);
}
