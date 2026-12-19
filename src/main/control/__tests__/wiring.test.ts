import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { sessionAccessPort } from '../index';
import { dashSessionAccess } from '../taskAccess';
import { cliDeps } from '../capabilities/appDeps';

// The real wiring, not the injection: what main.ts hands taskSessionService, and what
// dashctl resolves a worktree's project with.
describe('control wiring', () => {
  it("hands taskSessionService the control API's dashSessionAccess", () => {
    expect(sessionAccessPort.sessionAccess).toBe(dashSessionAccess);
  });

  it("gives dashctl git's mainCheckout, so a worktree resolves to its project", () => {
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
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
