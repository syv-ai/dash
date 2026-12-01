import type { GitStatus } from '@shared/types';

/** The branch and its upstream have moved apart: Files' sync text and the rail's counts show. */
export const isOutOfSync = (status: Pick<GitStatus, 'hasUpstream' | 'ahead' | 'behind'>): boolean =>
  status.hasUpstream && (status.ahead > 0 || status.behind > 0);
