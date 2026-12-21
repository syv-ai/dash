import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdoAccess } from '../adoApi';
import { AdoTokenUnreadableError } from '../forgeErrors';
import { forgeAccessFor, UnsupportedForgeError } from '../forgeAccess';

const m = vi.hoisted(() => ({ access: vi.fn((): unknown => null) }));

vi.mock('../ConnectionConfigService', () => ({
  connectionConfigService: { getAdoAccess: m.access },
}));

const access: AdoAccess = {
  organizationUrl: 'https://dev.azure.com/org',
  project: 'Proj',
  auth: { kind: 'az' },
};
const project = (gitRemote: string | null) => ({ id: 'p1', path: '/repo', gitRemote });

beforeEach(() => m.access.mockReturnValue(access));

describe('forgeAccessFor', () => {
  it("runs gh in the project's checkout unless given a worktree", () => {
    const remote = 'git@github.com:o/r.git';
    expect(forgeAccessFor(project(remote))).toEqual({ provider: 'github', remote, cwd: '/repo' });
    expect(forgeAccessFor(project(remote), { cwd: '/wt' })).toMatchObject({ cwd: '/wt' });
  });

  it("reaches Azure DevOps with the project's access", () => {
    const remote = 'https://dev.azure.com/org/Proj/_git/repo';
    expect(forgeAccessFor(project(remote))).toEqual({ provider: 'ado', remote, access });
    expect(m.access).toHaveBeenCalledWith('p1', remote);
  });

  it('asks to reconnect a saved token it cannot read', () => {
    m.access.mockReturnValue(null);
    expect(() => forgeAccessFor(project('https://dev.azure.com/org/Proj/_git/repo'))).toThrow(
      AdoTokenUnreadableError,
    );
  });

  it('refuses a remote it has no client for, coded rather than an exception', () => {
    for (const remote of [null, 'git@gitlab.com:o/r.git']) {
      expect(() => forgeAccessFor(project(remote))).toThrow(
        expect.objectContaining({ name: 'UnsupportedForgeError', code: 'UNAVAILABLE' }),
      );
    }
    expect(() => forgeAccessFor(project(null))).toThrow(UnsupportedForgeError);
  });
});
