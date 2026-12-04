import { describe, it, expect, vi, beforeEach } from 'vitest';

const created = { id: 'task-new', path: '/repo/.worktrees/port-setup-abc' };

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  createWorktree: vi.fn(),
  resolveBaseRef: vi.fn(async () => 'origin/main'),
  saveTask: vi.fn(),
  start: vi.fn(async () => {}),
  onboardingServices: undefined as
    | undefined
    | { migrate: (a: { signals: string[]; guesses: string[] }) => Promise<void> },
}));

vi.mock('@main/services/tasks', () => ({ TaskService: { create: mocks.create } }));
vi.mock('@main/services/worktree', () => ({
  worktreeService: { createWorktree: mocks.createWorktree, resolveBaseRef: mocks.resolveBaseRef },
}));
vi.mock('@main/db', () => ({
  DatabaseService: {
    getProjects: () => [{ id: 'proj-1', path: '/repo' }],
    saveTask: mocks.saveTask,
    markFeatureDismissed: vi.fn(),
  },
}));
vi.mock('@main/services/ports', () => ({
  detectPortsNeed: () => ({ needsPorts: true, signals: [], guesses: [] }),
  buildPortsSetupPrompt: () => 'set up ports',
  WorkspacePortsRuntime: { getPortsForTask: () => [] },
  portsConfigEvents: {},
}));
vi.mock('@main/utils/appWindow', () => ({ mainWindow: () => null }));
vi.mock('@main/utils/toast', () => ({ toastRenderer: vi.fn() }));
vi.mock('../../hostInstance', () => ({ wizardHost: () => ({ start: mocks.start }) }));
vi.mock('../PortsOnboardingWizard', () => ({
  PortsOnboardingWizard: class {
    constructor(_t: string, _p: string, _io: unknown, services: typeof mocks.onboardingServices) {
      mocks.onboardingServices = services;
    }
  },
}));

import { registerPortsWizard } from '../index';
import { getWizard, type RequestStartPayload } from '../../wizardRegistry';
import type { WizardWiring } from '../../WizardHost';

async function migrate(): Promise<void> {
  registerPortsWizard();
  const payload = { taskId: 'task-old', projectId: 'proj-1', cwd: '/repo' } as RequestStartPayload;
  getWizard('ports')!
    .startOpts(payload)
    .createWizard({} as WizardWiring);
  await mocks.onboardingServices!.migrate({ signals: ['vite'], guesses: [] });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockResolvedValue({ task: created, session: 'deferred' });
});

describe('ports wizard migrate', () => {
  it('creates the port-setup task through TaskService, with the setup prompt', async () => {
    await migrate();

    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'worktree-new-branch',
        projectId: 'proj-1',
        name: 'port-setup',
        baseRef: 'origin/main',
        pushRemote: false,
        initialPrompt: 'set up ports',
      }),
      { startSession: false, source: 'ui' },
    );
    expect(mocks.createWorktree).not.toHaveBeenCalled();
    expect(mocks.saveTask).not.toHaveBeenCalled();
  });

  it('starts the setup wizard on the task TaskService created', async () => {
    await migrate();

    expect(mocks.start).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: created.id, cwd: created.path, projectId: 'proj-1' }),
    );
  });
});
