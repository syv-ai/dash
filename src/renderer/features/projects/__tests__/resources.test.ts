import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureDevOpsConfig } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { adoConfig, adoForm, removeAdoConfig } from '../vcs/ado/adoConfig';
import { remoteBranchTasks } from '../resources';

/* What the project dialogs read from main, keyed by the project they show. */

const A: AzureDevOpsConfig = {
  organizationUrl: 'https://dev.azure.com/a',
  project: 'pa',
  pat: 'secret-a',
};

let configs: Map<string, AzureDevOpsConfig | null>;
let remote: Set<string>;
let api: Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  configs = new Map();
  remote = new Set();
  adoConfig.clear();
  remoteBranchTasks.clear();
  api = makeElectronApiMock({
    adoGetConfig: vi.fn((projectId: string) =>
      Promise.resolve({ success: true, data: configs.get(projectId) ?? null }),
    ),
    adoRemoveConfig: vi.fn(() => Promise.resolve({ success: true })),
    gitRemoteBranchExists: vi.fn(({ cwd }: { cwd: string }) =>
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
    expect(api.adoRemoveConfig).toHaveBeenCalledWith('a');
    expect(adoConfig.get('a').data).toBeNull();
  });
});

describe('adoForm', () => {
  it("the previous project's ADO config never lands in the form (#135)", async () => {
    configs.set('a', A);
    await adoConfig.ensure('a');
    const formA = adoForm('a', adoConfig.get('a'));
    expect(formA.initial).toMatchObject({ pat: 'secret-a', configured: true });

    // Project b's config is still loading: its form starts empty, under its own key.
    let answer!: (v: unknown) => void;
    api.adoGetConfig!.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const loadingB = adoConfig.ensure('b');
    const pendingB = adoForm('b', adoConfig.get('b'));
    expect(pendingB.initial).toEqual({ orgUrl: '', project: '', pat: '', configured: false });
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
    api.gitRemoteBranchExists!.mockRejectedValueOnce(new Error('offline'));
    remote.add('/wt/t2');
    const ids = await remoteBranchTasks.ensure({ projectId: 'p', tasks: [t('t1'), t('t2')] });
    expect(ids).toEqual(['t2']);
  });
});
