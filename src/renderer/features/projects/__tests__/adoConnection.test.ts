import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureDevOpsConfig } from '@shared/ado';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';

/* Saving or removing a project's Azure DevOps connection tells the PR cache,
 * which forgets what it asked the project's forge (see review's
 * forgeConnection.test for what that does). */

const review = vi.hoisted(() => ({ forgeConnectionChanged: vi.fn() }));
vi.mock('@renderer/features/review', () => review);

const { saveAdoConfig, removeAdoConfig } = await import('../vcs/ado/adoConfig');

const A: AzureDevOpsConfig = {
  organizationUrl: 'https://dev.azure.com/a',
  project: 'pa',
  pat: 'x',
};

beforeEach(() => {
  review.forgeConnectionChanged.mockClear();
  const api = makeElectronApiMock({
    'ado:saveConfig': vi.fn(() => Promise.resolve({ success: true })),
    'ado:removeConfig': vi.fn(() => Promise.resolve({ success: true })),
  } as never);
  vi.stubGlobal('window', { electronAPI: api });
});

describe("a project's Azure DevOps connection", () => {
  it('saved or removed, the PR cache is told', async () => {
    await saveAdoConfig('p1', A);
    expect(review.forgeConnectionChanged).toHaveBeenLastCalledWith('p1');
    await removeAdoConfig('p2');
    expect(review.forgeConnectionChanged).toHaveBeenLastCalledWith('p2');
    expect(review.forgeConnectionChanged).toHaveBeenCalledTimes(2);
  });
});
