import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { ActivityState } from '@shared/activity';
import type { Task } from '@shared/types';
import { ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';
// Transforms the graph at collection, which no test's timeout bounds.
import '../rolePrompt';

/* Saving the orchestrator's role prompt from Settings (Save, Reset to default):
 * a live session asks first and restarts; a cancel leaves the store as it was. */

const h = vi.hoisted(() => ({ restartAgent: vi.fn((_taskId: string) => Promise.resolve()) }));
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: {
    restartAgent: h.restartAgent,
    dispose: vi.fn(),
    disposeTaskServices: vi.fn(),
    restartAllForTask: vi.fn(),
  },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const orchestrator = { id: ORCHESTRATOR_TASK_ID, jobId: null } as Task;
const settle = () => new Promise((r) => setTimeout(r, 0));

async function setup(state?: ActivityState) {
  vi.resetModules();
  const { useRuntime } = await import('@renderer/state/runtime');
  const { useSettings } = await import('@renderer/state/settings');
  const { confirmQueue } = await import('@renderer/platform');
  const { applyRolePrompt } = await import('../rolePrompt');
  useRuntime.setState({ taskActivity: state ? { [orchestrator.id]: { state } } : {} });
  useSettings.setState({ orchestratorPrompt: 'Mine.' });
  return {
    save: (to: string | null) => applyRolePrompt(orchestrator, to),
    stored: () => useSettings.getState().orchestratorPrompt,
    asked: () => confirmQueue.pending(),
    answer: (confirmed: boolean) => confirmQueue.pending()!.settle({ confirmed, checked: false }),
  };
}

beforeEach(() => {
  h.restartAgent.mockClear();
  installWindow(makeElectronApiMock());
});
afterEach(() => resetWindow());

describe("the orchestrator's role prompt", () => {
  it('a reset cancelled at the restart confirm leaves the saved prompt, and restarts nothing', async () => {
    const c = await setup('idle');
    const saved = c.save(null);
    await settle();
    expect(c.asked()?.title).toBe('Restart with this role prompt?');
    c.answer(false);
    expect(await saved).toBe(false);
    expect(c.stored()).toBe('Mine.');
    expect(h.restartAgent).not.toHaveBeenCalled();
  });

  it("a confirmed reset goes back to Dash's own and restarts the session", async () => {
    const c = await setup('idle');
    const saved = c.save(null);
    await settle();
    c.answer(true);
    expect(await saved).toBe(true);
    expect(c.stored()).toBeNull();
    expect(h.restartAgent).toHaveBeenCalledWith(ORCHESTRATOR_TASK_ID);
  });

  it('with no session saves without asking', async () => {
    const c = await setup();
    expect(await c.save('Be brief.')).toBe(true);
    expect(c.asked()).toBeNull();
    expect(c.stored()).toBe('Be brief.');
    expect(h.restartAgent).not.toHaveBeenCalled();
  });
});
