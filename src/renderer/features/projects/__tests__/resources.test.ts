import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureDevOpsConfig } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { adoConfig, adoDraft, removeAdoConfig, saveAdoConfig } from '../vcs/ado/adoConfig';
import { remoteBranchTasks } from '../resources';

/* What the project dialogs read from main, keyed by the project they show. */

const settle = () => new Promise((r) => setTimeout(r, 0));
const A: AzureDevOpsConfig = {
  organizationUrl: 'https://dev.azure.com/a',
  project: 'pa',
  pat: 'secret-a',
};

let configs: Map<string | undefined, AzureDevOpsConfig | null>;
let remote: Set<string>;
let api: Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  configs = new Map();
  remote = new Set();
  adoConfig.clear();
  remoteBranchTasks.clear();
  api = makeElectronApiMock({
    adoGetConfig: vi.fn((projectId?: string) =>
      Promise.resolve({ success: true, data: configs.get(projectId) ?? null }),
    ),
    adoSaveConfig: vi.fn(() => Promise.resolve({ success: true })),
    adoRemoveConfig: vi.fn(() => Promise.resolve({ success: true })),
    gitRemoteBranchExists: vi.fn(({ cwd }: { cwd: string }) =>
      Promise.resolve({ success: true, data: remote.has(cwd) }),
    ),
  }) as unknown as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
});

describe('adoConfig', () => {
  it("the previous project's ADO config never lands in the form", async () => {
    configs.set('a', A);
    await adoConfig.ensure('a');
    expect(adoDraft(adoConfig.get('a').data)).toMatchObject({ pat: 'secret-a', configured: true });
    const loading = adoConfig.ensure('b');
    expect(adoDraft(adoConfig.get('b').data)).toEqual({
      orgUrl: '',
      project: '',
      pat: '',
      configured: false,
    });
    await loading;
    expect(adoDraft(adoConfig.get('b').data)).toMatchObject({ pat: '', configured: false });
  });

  it('a slower reply for the previous project does not land under the new one', async () => {
    configs.set('a', A);
    const first = adoConfig.ensure('a');
    void adoConfig.ensure('b');
    await first;
    await settle();
    expect(adoConfig.get('b').data).toBeNull();
  });

  it('saving writes the config through, for that project only', async () => {
    await adoConfig.ensure('b');
    await saveAdoConfig('b', A);
    expect(api.adoSaveConfig).toHaveBeenCalledWith(A, 'b');
    expect(adoConfig.get('b').data).toEqual(A);
    expect(adoConfig.get('a').data).toBeUndefined();
  });

  it('removing clears it', async () => {
    configs.set('a', A);
    await adoConfig.ensure('a');
    await removeAdoConfig('a');
    expect(api.adoRemoveConfig).toHaveBeenCalledWith('a');
    expect(adoConfig.get('a').data).toBeNull();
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
