import type { ActivityInfo } from '@shared/types';
import { StatusDot } from '@renderer/ui/components';
import { agentState } from '@renderer/features/tasks';
import { Tooltip } from '@renderer/ui/primitives';

/** A task's agent state on the project page: the same StatusDot (and
 *  colours) as the sidebar, with the reason in a tooltip. */
export function ActivityDot({ info }: { info?: ActivityInfo }) {
  // The project page doesn't track what was seen: an idle session reads idle.
  const state = agentState(info, false);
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
