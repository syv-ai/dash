import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';

/* The orchestrator's session as its Settings switch turns off. */

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  const closeTask = vi.fn(async () => {});
  return {
    closeTask,
    useProjects: createStore(() => ({ closeTask })),
    useRuntime: createStore(() => ({ taskActivity: {} as Record<string, { state: string }> })),
    useSettings: createStore(() => ({ orchestratorEnabled: true })),
  };
});

vi.mock('@renderer/state/projects/projectsStore', () => ({ useProjects: s.useProjects }));
vi.mock('@renderer/state/runtime/runtimeStore', () => ({ useRuntime: s.useRuntime }));
vi.mock('@renderer/state/settings/settingsStore', () => ({ useSettings: s.useSettings }));

const { sleepOrchestratorWhenOff } = await import('../orchestratorSleep');

let stop: (() => void) | null = null;
beforeEach(() => {
  s.closeTask.mockClear();
  s.useSettings.setState({ orchestratorEnabled: true });
  stop = sleepOrchestratorWhenOff();
});
afterEach(() => stop?.());

describe('sleepOrchestratorWhenOff', () => {
  it('puts a live orchestrator to sleep as its switch turns off', () => {
    s.useRuntime.setState({ taskActivity: { [ORCHESTRATOR_TASK_ID]: { state: 'idle' } } });
    s.useSettings.setState({ orchestratorEnabled: false });
    expect(s.closeTask).toHaveBeenCalledExactlyOnceWith(ORCHESTRATOR_TASK_ID);
  });

  it('leaves one already asleep alone, and does nothing as it turns on', () => {
    s.useRuntime.setState({ taskActivity: { [ORCHESTRATOR_TASK_ID]: { state: 'stopped' } } });
    s.useSettings.setState({ orchestratorEnabled: false });
    s.useRuntime.setState({ taskActivity: { [ORCHESTRATOR_TASK_ID]: { state: 'idle' } } });
    s.useSettings.setState({ orchestratorEnabled: true });
    expect(s.closeTask).not.toHaveBeenCalled();
  });
});
