import { describe, it, expect } from 'vitest';
import type { Project } from '@shared/types';
import type { AdoAccess } from '@main/services/forge';
import {
  prContextWith,
  prContextForProjectWith,
  UnsupportedForgeError,
  type PrContextDeps,
} from '../resolve';
import { AdoTokenUnreadableError } from '@main/services/forge';

const project = (gitRemote: string | null): Project => ({
  id: 'p1',
  name: 'p',
  path: '/repo',
  isGitRepo: true,
  gitRemote,
  gitBranch: 'main',
  baseRef: null,
  archivedAt: null,
  createdAt: '',
  updatedAt: '',
});
const ado: AdoAccess = {
  organizationUrl: 'https://dev.azure.com/org',
  project: 'Proj',
  auth: { kind: 'pat', pat: 'x' },
};
/** The app's lookups, `access` being what `getAdoAccess` answers (null: a saved PAT Dash can't read). */
const deps = (remote: string | null, access: AdoAccess | null = ado): PrContextDeps => ({
  getProject: (id) => (id === 'p1' ? project(remote) : undefined),
  getAdoAccess: () => access,
});

describe('prContextWith', () => {
  it('uses GitHub for a GitHub remote', () => {
    const remote = 'git@github.com:o/r.git';
    const r = prContextWith('p1', '/wt', deps(remote));
    expect(r.provider).toBe('github');
    expect(r.ctx).toEqual({ cwd: '/wt', projectId: 'p1', remote });
  });

  it('refuses a project without a remote, or on a forge without a provider', () => {
    for (const remote of [null, 'git@gitlab.com:o/r.git']) {
      expect(() => prContextWith('p1', '/wt', deps(remote))).toThrow(UnsupportedForgeError);
    }
  });

  it('needs a repository for an ADO remote', () => {
    expect(() => prContextWith('p1', '/wt', deps('https://dev.azure.com/org/Proj'))).toThrow(
      'Could not determine repository from remote',
    );
  });

  it('asks to reconnect a connection whose token Dash cannot read', () => {
    const remote = 'git@ssh.dev.azure.com:v3/org/Proj/repo';
    const unreadable = deps(remote, null);
    expect(() => prContextWith('p1', '/wt', unreadable)).toThrow(AdoTokenUnreadableError);
    // The code the renderer offers to reconnect on (`UNAUTHORIZED`).
    expect(() => prContextWith('p1', '/wt', unreadable)).toThrow(
      expect.objectContaining({ code: 'UNAUTHORIZED' }),
    );
  });

  it('passes an ADO remote its access and repository', () => {
    const remote = 'git@ssh.dev.azure.com:v3/org/Proj/repo';
    const r = prContextWith('p1', '/wt', deps(remote));
    expect(r.provider).toBe('ado');
    expect(r.ctx.ado).toEqual({ ...ado, repository: 'repo' });
  });

  it('refuses an unknown project', () => {
    expect(() => prContextWith('nope', '/wt', deps(null))).toThrow('Unknown project');
  });
});

describe('prContextForProjectWith', () => {
  it("runs at the project's own checkout", () => {
    const remote = 'git@github.com:o/r.git';
    expect(prContextForProjectWith('p1', deps(remote)).ctx).toEqual({
      cwd: '/repo',
      projectId: 'p1',
      remote,
    });
  });

  it('refuses a project it does not know', () => {
    expect(() => prContextForProjectWith('nope', deps(null))).toThrow('Unknown project');
  });
});
