import { describe, it, expect } from 'vitest';
import type { AdoTokenKept, AzureDevOpsConfig, Project } from '@shared/types';
import {
  prContextFor,
  prContextForProject,
  UnsupportedForgeError,
  type PrContextDeps,
} from '../resolve';
import { AdoNotConfiguredError, AdoTokenUnreadableError } from '../forgeErrors';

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
const ado: AzureDevOpsConfig = {
  organizationUrl: 'https://dev.azure.com/org',
  project: 'Proj',
  pat: 'x',
};
const deps = (
  remote: string | null,
  config: AzureDevOpsConfig | null = null,
  tokenKept: AdoTokenKept = 'keychain',
): PrContextDeps => ({
  getProject: (id) => (id === 'p1' ? project(remote) : undefined),
  getAdoAccess: () =>
    tokenKept === 'unreadable' || !config
      ? null
      : {
          organizationUrl: config.organizationUrl,
          project: config.project,
          auth: { kind: 'pat', pat: config.pat },
        },
  getAdoConnection: () =>
    config && { organizationUrl: config.organizationUrl, project: config.project, tokenKept },
});

describe('prContextFor', () => {
  it('uses GitHub for a GitHub remote', () => {
    const remote = 'git@github.com:o/r.git';
    const r = prContextFor('p1', '/wt', deps(remote));
    expect(r.provider).toBe('github');
    expect(r.ctx).toEqual({ cwd: '/wt', projectId: 'p1', remote });
  });

  it('refuses a project without a remote, or on a forge without a provider', () => {
    for (const remote of [null, 'git@gitlab.com:o/r.git']) {
      expect(() => prContextFor('p1', '/wt', deps(remote))).toThrow(UnsupportedForgeError);
    }
  });

  it('needs an ADO config and a repository for an ADO remote', () => {
    const remote = 'git@ssh.dev.azure.com:v3/org/Proj/repo';
    expect(() => prContextFor('p1', '/wt', deps(remote))).toThrow(AdoNotConfiguredError);
    // The code the renderer offers to connect on (`NOT_CONFIGURED`).
    expect(() => prContextFor('p1', '/wt', deps(remote))).toThrow(
      expect.objectContaining({ code: 'NOT_CONFIGURED' }),
    );
    expect(() => prContextFor('p1', '/wt', deps('https://dev.azure.com/org/Proj', ado))).toThrow(
      'Could not determine repository from remote',
    );
  });

  it('asks to reconnect a connection whose token Dash cannot read', () => {
    const remote = 'git@ssh.dev.azure.com:v3/org/Proj/repo';
    const unreadable = deps(remote, ado, 'unreadable');
    expect(() => prContextFor('p1', '/wt', unreadable)).toThrow(AdoTokenUnreadableError);
    // The code the renderer offers to reconnect on (`UNAUTHORIZED`).
    expect(() => prContextFor('p1', '/wt', unreadable)).toThrow(
      expect.objectContaining({ code: 'UNAUTHORIZED' }),
    );
  });

  it('passes an ADO remote its config and repository', () => {
    const remote = 'git@ssh.dev.azure.com:v3/org/Proj/repo';
    const r = prContextFor('p1', '/wt', deps(remote, ado));
    expect(r.provider).toBe('ado');
    expect(r.ctx.ado).toEqual({
      organizationUrl: ado.organizationUrl,
      project: ado.project,
      auth: { kind: 'pat', pat: ado.pat },
      repository: 'repo',
    });
  });

  it('refuses an unknown project', () => {
    expect(() => prContextFor('nope', '/wt', deps(null))).toThrow('Unknown project');
  });
});

describe('prContextForProject', () => {
  it("runs at the project's own checkout", () => {
    const remote = 'git@github.com:o/r.git';
    expect(prContextForProject('p1', deps(remote)).ctx).toEqual({
      cwd: '/repo',
      projectId: 'p1',
      remote,
    });
  });

  it('refuses a project it does not know', () => {
    expect(() => prContextForProject('nope', deps(null))).toThrow('Unknown project');
  });
});
