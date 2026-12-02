import type { ActivityInfo } from '@shared/types';
import { StatusDot } from '@renderer/ui/components';
import { agentState, STATE_LABELS, stateTooltip } from '@renderer/features/tasks';
import { Tooltip } from '@renderer/ui/primitives';

/** A task's agent state on the project page: the same StatusDot (and
 *  colours) as the sidebar, with the reason in a tooltip. */
export function ActivityDot({ info }: { info?: ActivityInfo }) {
  // The project page doesn't track what was seen: an idle session reads idle.
  const state = agentState(info, false);
  if (state === 'asleep') return <StatusDot state="asleep" />;
  return (
    <Tooltip content={stateTooltip(state, info)}>
      <span className="inline-flex">
        <StatusDot state={state} label={STATE_LABELS[state]} />
      </span>
    </Tooltip>
  );
}
