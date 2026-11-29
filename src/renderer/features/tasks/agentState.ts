import type { ActivityInfo } from '@shared/types';
import type { AgentState } from '@renderer/ui/components';

/**
 * A task's agent state, the one mapping its dot reads (the sidebar's rows, the
 * project page's dots and counts). `waiting` needs you, `error` failed, `busy`
 * works; an idle session is done until the user has seen it, then idle. A
 * sleeping (`stopped`) session and one that never ran are asleep: no live
 * session.
 */
export function agentState(info: ActivityInfo | undefined, unseen: boolean): AgentState {
  switch (info?.state) {
    case 'waiting':
      return 'needs';
    case 'error':
      return 'fail';
    case 'busy':
      return 'work';
    case 'idle':
      return unseen ? 'done' : 'idle';
    default:
      return 'asleep';
  }
}
