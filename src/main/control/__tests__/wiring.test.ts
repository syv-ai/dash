import { describe, it, expect, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { registry, sessionAccessPort, setOrchestratorEnabled } from '../index';
import { ORCHESTRATOR_OFF, SETTINGS_PENDING } from '../scope';
import { makeTask } from './fixtures';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';

const orchestratorTask = makeTask({
  id: ORCHESTRATOR_TASK_ID,
  projectId: ORCHESTRATOR_PROJECT_ID,
  dashAccess: true,
});
vi.mock('@main/db', () => ({
  databaseService: {
    getListedProjects: () => [],
    getTask: (id: string) => (id === orchestratorTask.id ? orchestratorTask : undefined),
  },
}));
import { dashSessionAccess } from '../taskAccess';
import { cliDeps } from '../capabilities/appDeps';

// The real wiring, not the injection: what main.ts hands taskSessionService, and what
// dashctl resolves a worktree's project with.
describe('control wiring', () => {
  it("hands taskSessionService the control API's dashSessionAccess", () => {
    expect(sessionAccessPort.sessionAccess).toBe(dashSessionAccess);
  });

  it("gives dashctl git's mainCheckout, so a worktree resolves to its project", async () => {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-wiring-')));
    try {
      const repo = path.join(tmp, 'repo');
      const git = (...args: string[]) => spawnSync('git', args, { cwd: repo, stdio: 'ignore' });
      fs.mkdirSync(repo);
      git('init', '-q');
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
      git('worktree', 'add', '-q', path.join(tmp, 'tree'));
      expect(cliDeps().mainCheckout(path.join(tmp, 'tree'))).toBe(repo);
      expect(cliDeps().mainCheckout(tmp)).toBeNull();
    } finally {
      await removeDir(tmp);
    }
  });

  it('refuses the orchestrator task until the renderer pushes its switch, saying Dash is starting, not that it is off', () => {
    const caller = { kind: 'task', taskId: ORCHESTRATOR_TASK_ID } as const;
    const refusal = () => {
      try {
        registry.listFor(caller);
        return null;
      } catch (err) {
        return (err as Error).message;
      }
    };
    expect(refusal()).toBe(SETTINGS_PENDING);
    setOrchestratorEnabled(true);
    expect(refusal()).toBeNull();
    setOrchestratorEnabled(false);
    expect(refusal()).toBe(ORCHESTRATOR_OFF);
  });
});
