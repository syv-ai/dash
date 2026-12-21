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

vi.mock('@main/services/tasks', () => ({ createTask: mocks.create }));
vi.mock('@main/services/worktree', () => ({
  worktreeService: { createWorktree: mocks.createWorktree, resolveBaseRef: mocks.resolveBaseRef },
}));
vi.mock('@main/db', () => ({
  databaseService: {
    getProject: (id: string) => (id === 'proj-1' ? { id, path: '/repo' } : undefined),
    saveTask: mocks.saveTask,
    markFeatureDismissed: vi.fn(),
  },
}));
vi.mock('@main/services/ports', () => ({
  detectPortsNeed: () => ({ needsPorts: true, signals: [], guesses: [] }),
  buildPortsSetupPrompt: () => 'set up ports',
  getTaskPorts: () => [],
  portsConfigWatcher: { events: {} },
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

import { portsOnboardingStart } from '../index';
import type { WizardIo } from '../../WizardOrchestrator';

async function migrate(): Promise<void> {
  portsOnboardingStart({ taskId: 'task-old', projectId: 'proj-1', cwd: '/repo' }).createWizard(
    {} as WizardIo,
  );
  await mocks.onboardingServices!.migrate({ signals: ['vite'], guesses: [] });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockResolvedValue({ task: created, session: 'deferred' });
});

describe('ports wizard migrate', () => {
  it('creates the port-setup task through createTask, with the setup prompt', async () => {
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

  it('starts the setup wizard on the task createTask created', async () => {
    await migrate();

    expect(mocks.start).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: created.id, projectId: 'proj-1' }),
    );
  });
});
