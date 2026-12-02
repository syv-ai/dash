import type { ActivityInfo } from '@shared/activity';
import { StatusDot, type AgentState } from '@renderer/ui/components';
import { Tooltip } from '@renderer/ui/primitives';
import { agentState, STATE_LABELS, stateTooltip } from './agentState';

/**
 * A task's state dot, with what it is doing, waits on or failed of in a
 * tooltip; a sleeping task's dot has none. `state` defaults to the session's
 * own, with nothing unseen (the project page doesn't track what was seen).
 */
export function TaskStateDot({
  info,
  state = agentState(info, false),
}: {
  info: ActivityInfo | undefined;
  state?: AgentState;
}) {
  if (state === 'asleep') return <StatusDot state="asleep" />;
  return (
    <Tooltip content={stateTooltip(state, info)}>
      <span className="inline-flex">
        <StatusDot state={state} label={STATE_LABELS[state]} />
      </span>
    </Tooltip>
  );
}
