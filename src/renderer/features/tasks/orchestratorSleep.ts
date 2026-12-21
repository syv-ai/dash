import { ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';
import { onSelect, type Unsubscribe } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { hasLiveSession } from './agentState';

/** Turning the orchestrator off in Settings puts its session to sleep, as
 *  "Put to sleep" would: nothing would show it any more. */
export function sleepOrchestratorWhenOff(): Unsubscribe {
  return onSelect(
    useSettings,
    (s) => s.orchestratorEnabled,
    (on) => {
      const state = useRuntime.getState().taskActivity[ORCHESTRATOR_TASK_ID]?.state;
      if (!on && hasLiveSession(state)) void useProjects.getState().closeTask(ORCHESTRATOR_TASK_ID);
    },
  );
}
