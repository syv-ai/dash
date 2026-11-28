import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureDevOpsConfig } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { adoConfig, removeAdoConfig } from '../vcs/ado/adoConfig';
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
