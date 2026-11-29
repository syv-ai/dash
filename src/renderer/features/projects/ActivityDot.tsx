import type { ActivityInfo } from '@shared/types';
import { StatusDot, type AgentState } from '@renderer/ui/components';
import { Tooltip } from '@renderer/ui/primitives';

/** A task's activity as the agent state its dot shows: the one mapping, for
 *  a task's dot and the page's counts. */
export function agentStateOf(state: ActivityInfo['state'] | undefined): AgentState {
  switch (state) {
    case 'error':
      return 'fail';
    case 'waiting':
      return 'needs';
    case 'busy':
      return 'work';
    case 'idle':
      return 'idle';
    default:
      return 'asleep';
  }
}

/** A task's agent state on the project page: the same StatusDot (and
 *  colours) as the sidebar, with the reason in a tooltip. */
export function ActivityDot({ info }: { info?: ActivityInfo }) {
  const state = agentStateOf(info?.state);
  const label = (() => {
    switch (info?.state) {
      case 'error':
        return info.error?.type === 'rate_limit'
          ? 'Rate limited'
          : info.error?.type === 'authentication_failed'
            ? 'Auth error'
            : 'Error';
      case 'waiting':
        return 'Waiting for you';
      case 'busy':
        return info.compacting ? 'Compacting context…' : info.tool?.label || 'Claude is working';
      case 'idle':
        return 'Idle';
      default:
        return 'Asleep';
    }
  })();
  if (state === 'asleep') return <StatusDot state="asleep" />;
  return (
    <Tooltip content={label}>
      <span className="inline-flex">
        <StatusDot state={state} label={label} />
      </span>
    </Tooltip>
  );
}
