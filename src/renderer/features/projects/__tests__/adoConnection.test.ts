import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureDevOpsConfig } from '@shared/ado';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';

/* Saving or removing a project's Azure DevOps connection tells the lists of
 * its forge, which forget what they asked it (see review's
 * forgeConnection.test for what the PR lists do). */

const projects = vi.hoisted(() => ({ forgeConnectionChanged: vi.fn() }));
vi.mock('@renderer/state/projects', () => projects);

const { saveAdoConfig, removeAdoConfig } = await import('../vcs/ado/adoConfig');

const A: AzureDevOpsConfig = {
  organizationUrl: 'https://dev.azure.com/a',
  project: 'pa',
  pat: 'x',
};

beforeEach(() => {
  projects.forgeConnectionChanged.mockClear();
  const api = makeElectronApiMock({
    'ado:saveConfig': vi.fn(() => Promise.resolve({ success: true })),
    'ado:removeConfig': vi.fn(() => Promise.resolve({ success: true })),
  } as never);
  vi.stubGlobal('window', { electronAPI: api });
});

describe("a project's Azure DevOps connection", () => {
  it('saved or removed, the lists of its forge are told', async () => {
    await saveAdoConfig('p1', A);
    expect(projects.forgeConnectionChanged).toHaveBeenLastCalledWith('p1');
    await removeAdoConfig('p2');
    expect(projects.forgeConnectionChanged).toHaveBeenLastCalledWith('p2');
    expect(projects.forgeConnectionChanged).toHaveBeenCalledTimes(2);
  });
});
