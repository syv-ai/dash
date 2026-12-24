import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdoConnection } from '@shared/ado';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { adoConfig, adoForm, removeAdoConfig } from '../vcs/ado/adoConfig';
import { projectSettings, projectSidebarTabs, remoteBranchTasks } from '../resources';

/* What the project dialogs read from main, keyed by the project they show. */

const A: AdoConnection = {
  organizationUrl: 'https://dev.azure.com/a',
  project: 'pa',
  tokenKept: 'keychain',
};

let configs: Map<string, AdoConnection | null>;
let remote: Set<string>;
let api: Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  configs = new Map();
  remote = new Set();
  adoConfig.clear();
  remoteBranchTasks.clear();
  api = makeElectronApiMock({
    'ado:getConfig': vi.fn((projectId: string) =>
      Promise.resolve({ success: true, data: configs.get(projectId) ?? null }),
    ),
    'ado:removeConfig': vi.fn(() => Promise.resolve({ success: true })),
    'git:remoteBranchExists': vi.fn(({ cwd }: { cwd: string }) =>
      Promise.resolve({ success: true, data: remote.has(cwd) }),
    ),
  }) as unknown as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
});

describe('adoConfig', () => {
  it('removing clears it', async () => {
    configs.set('a', A);
    await adoConfig.ensure('a');
    await removeAdoConfig('a');
    expect(api['ado:removeConfig']).toHaveBeenCalledWith('a');
    expect(adoConfig.get('a').data).toBeNull();
  });
});

describe('adoForm', () => {
  it("the previous project's ADO config never lands in the form (#135)", async () => {
    configs.set('a', A);
    await adoConfig.ensure('a');
    const formA = adoForm('a', adoConfig.get('a'));
    expect(formA.initial).toMatchObject({ orgUrl: A.organizationUrl, configured: true });

    // Project b's config is still loading: its form starts empty, under its own key.
    let answer!: (v: unknown) => void;
    api['ado:getConfig']!.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const loadingB = adoConfig.ensure('b');
    const pendingB = adoForm('b', adoConfig.get('b'));
    expect(pendingB.initial).toEqual({ orgUrl: '', project: '', configured: false });
    expect(pendingB.key).not.toBe(formA.key);

    // It has none: still empty, and the fields start again now it has landed.
    answer({ success: true, data: null });
    await loadingB;
    const formB = adoForm('b', adoConfig.get('b'));
    expect(formB.initial).toEqual(pendingB.initial);
    expect(formB.key).not.toBe(pendingB.key);
  });
});

describe('remoteBranchTasks', () => {
  const t = (id: string) => ({ id, path: `/wt/${id}`, branch: id });

  it('lists the tasks whose branch is on the remote', async () => {
    remote.add('/wt/t2');
    const ids = await remoteBranchTasks.ensure({ projectId: 'p', tasks: [t('t1'), t('t2')] });
    expect(ids).toEqual(['t2']);
  });

  it('a failed lookup leaves that task out', async () => {
    api['git:remoteBranchExists']!.mockRejectedValueOnce(new Error('offline'));
    remote.add('/wt/t2');
    const ids = await remoteBranchTasks.ensure({ projectId: 'p', tasks: [t('t1'), t('t2')] });
    expect(ids).toEqual(['t2']);
  });
});

describe('projectSettings', () => {
  const ok = <T>(data: T) => Promise.resolve({ success: true, data });

  it('reads no config.json as none, to seed defaults', async () => {
    api['workspaceConfig:read'] = vi.fn(() => ok(null));
    api['workspaceConfig:readLocal'] = vi.fn(() => ok({}));
    await expect(projectSettings.ensure({ path: '/p', opening: 1 })).resolves.toEqual({
      shared: null,
      local: {},
    });
  });

  it("fails with main's reason for a file it can't read, never seeding defaults over it", async () => {
    const error = ".dash/config.json can't be read as JSON (Unexpected token).";
    api['workspaceConfig:read'] = vi.fn(() =>
      Promise.resolve({ success: false, error, code: 'VALIDATION' }),
    );
    api['workspaceConfig:readLocal'] = vi.fn(() => ok({}));
    await expect(projectSettings.ensure({ path: '/p', opening: 2 })).rejects.toThrow(error);
    expect(projectSettings.get({ path: '/p', opening: 2 })).toMatchObject({
      status: 'error',
      data: undefined,
    });
  });
});

describe('projectSidebarTabs', () => {
  it('holds every listed project, however many', async () => {
    api['workspaceConfig:readLocal'] = vi.fn(() =>
      Promise.resolve({ success: true, data: { sidebarTabs: { history: 'hide' } } }),
    );
    const paths = Array.from({ length: 100 }, (_, n) => `/p${n}`);
    await Promise.all(paths.map((path) => projectSidebarTabs.ensure(path)));
    expect(paths.filter((path) => !projectSidebarTabs.get(path).data)).toEqual([]);
  });
});
