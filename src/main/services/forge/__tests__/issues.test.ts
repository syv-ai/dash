import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureDevOpsWorkItem } from '@shared/ado';
import type { GithubIssue } from '@shared/github';
import { AdoRequestError, type AdoAccess } from '../adoApi';
import {
  getIssue,
  getLinkedIssue,
  listIssues,
  searchProjectAdoWorkItems,
  searchProjectGithubIssues,
} from '../issues';

const m = vi.hoisted(() => ({
  access: vi.fn((): unknown => null),
  cliStatus: vi.fn(async (_host: string | null) => 'signed-in'),
  searchGithubIssues: vi.fn(),
  getGithubIssue: vi.fn(),
  searchAdoWorkItems: vi.fn(),
  getAdoWorkItemDetail: vi.fn(),
}));

vi.mock('../ConnectionConfigService', () => ({
  connectionConfigService: { getAdoAccess: m.access },
}));
vi.mock('../githubCli', async (actual) => ({
  ...(await actual<typeof import('../githubCli')>()),
  getGithubCliStatus: m.cliStatus,
  searchGithubIssues: m.searchGithubIssues,
  getGithubIssue: m.getGithubIssue,
}));
vi.mock('../adoApi', async (actual) => ({
  ...(await actual<typeof import('../adoApi')>()),
  searchAdoWorkItems: m.searchAdoWorkItems,
  getAdoWorkItemDetail: m.getAdoWorkItemDetail,
}));

const github = { id: 'p1', path: '/repo', gitRemote: 'https://github.com/o/r.git' };
const ado = { id: 'p2', path: '/ado', gitRemote: 'https://dev.azure.com/org/Proj/_git/repo' };
const access: AdoAccess = {
  organizationUrl: 'https://dev.azure.com/org',
  project: 'Proj',
  auth: { kind: 'pat', pat: 'p' },
};
const issue: GithubIssue = {
  number: 7,
  title: 'Bug',
  labels: ['bug'],
  state: 'OPEN',
  body: 'b',
  url: 'https://github.com/o/r/issues/7',
  assignees: [],
};
const workItem: AzureDevOpsWorkItem = {
  id: 9,
  title: 'Story',
  state: 'New',
  type: 'User Story',
  url: 'u',
};
/** gh exiting non-zero, as execFile rejects. */
const ghExit = (stderr: string) => Object.assign(new Error('Command failed'), { code: 1, stderr });

beforeEach(() => {
  vi.clearAllMocks();
  m.access.mockReturnValue(access);
  m.cliStatus.mockResolvedValue('signed-in');
});

describe('listIssues', () => {
  it("lists a GitHub project's issues through gh in its folder", async () => {
    m.searchGithubIssues.mockResolvedValue([issue]);
    expect(await listIssues(github, 'crash')).toEqual([
      expect.objectContaining({ provider: 'github', id: 7, open: true, state: 'Open' }),
    ]);
    expect(m.searchGithubIssues).toHaveBeenCalledWith('/repo', 'crash');
  });

  it("lists an Azure DevOps project's work items with its access", async () => {
    m.searchAdoWorkItems.mockResolvedValue([workItem]);
    expect(await listIssues(ado, '')).toEqual([
      expect.objectContaining({ provider: 'ado', id: 9, kind: 'User Story', open: true }),
    ]);
    expect(m.access).toHaveBeenCalledWith('p2', ado.gitRemote);
    expect(m.searchAdoWorkItems).toHaveBeenCalledWith(access, '');
  });

  it("answers gh's missing login as GH_SIGNED_OUT, asked of the remote's host", async () => {
    m.searchGithubIssues.mockRejectedValue(ghExit('gh auth login'));
    m.cliStatus.mockResolvedValue('signed-out');
    await expect(listIssues(github, '')).rejects.toMatchObject({ code: 'GH_SIGNED_OUT' });
    expect(m.cliStatus).toHaveBeenCalledWith('github.com');
  });

  it("answers gh's own refusal as REMOTE, in gh's words", async () => {
    m.searchGithubIssues.mockRejectedValue(ghExit('could not resolve to a Repository\nmore'));
    await expect(listIssues(github, '')).rejects.toMatchObject({
      code: 'REMOTE',
      message: 'could not resolve to a Repository',
    });
  });

  it('answers gh printing more than Dash reads as REMOTE, not as an exception', async () => {
    m.searchGithubIssues.mockRejectedValue(
      Object.assign(new RangeError('stdout maxBuffer length exceeded'), {
        code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
      }),
    );
    await expect(listIssues(github, '')).rejects.toMatchObject({ code: 'REMOTE' });
  });

  it('answers a refused PAT as UNAUTHORIZED and an unreachable Azure DevOps as REMOTE', async () => {
    m.searchAdoWorkItems.mockRejectedValueOnce(new AdoRequestError('rejected', 401));
    await expect(listIssues(ado, '')).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    m.searchAdoWorkItems.mockRejectedValueOnce(new AdoRequestError("Couldn't reach"));
    await expect(listIssues(ado, '')).rejects.toMatchObject({ code: 'REMOTE' });
  });

  it('answers a saved PAT Dash cannot read as UNAUTHORIZED, asking nothing', async () => {
    m.access.mockReturnValue(null);
    await expect(listIssues(ado, '')).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(m.searchAdoWorkItems).not.toHaveBeenCalled();
  });

  it('refuses a project on no forge Dash knows as UNAVAILABLE', async () => {
    await expect(listIssues({ ...github, gitRemote: null }, '')).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
  });
});

describe("the new-task dialog's searches", () => {
  it("answer gh's missing login as GH_SIGNED_OUT and a refused PAT as UNAUTHORIZED", async () => {
    m.searchGithubIssues.mockRejectedValue(ghExit('gh auth login'));
    m.cliStatus.mockResolvedValue('signed-out');
    await expect(searchProjectGithubIssues(github, 'crash')).rejects.toMatchObject({
      code: 'GH_SIGNED_OUT',
    });
    m.searchAdoWorkItems.mockRejectedValue(new AdoRequestError('rejected', 401));
    await expect(searchProjectAdoWorkItems(ado, 'crash')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('give the items as the forge has them, to link as they are', async () => {
    m.searchGithubIssues.mockResolvedValue([issue]);
    m.searchAdoWorkItems.mockResolvedValue([workItem]);
    expect(await searchProjectGithubIssues(github, 'crash')).toEqual([issue]);
    expect(m.searchGithubIssues).toHaveBeenCalledWith('/repo', 'crash');
    expect(await searchProjectAdoWorkItems(ado, 'crash')).toEqual([workItem]);
    expect(m.searchAdoWorkItems).toHaveBeenCalledWith(access, 'crash');
  });

  it('let a failure that is no forge refusal through as it is, to be reported', async () => {
    const bug = new TypeError('cannot read title');
    m.searchGithubIssues.mockRejectedValue(bug);
    await expect(searchProjectGithubIssues(github, '')).rejects.toBe(bug);
    m.searchAdoWorkItems.mockRejectedValue(bug);
    await expect(searchProjectAdoWorkItems(ado, '')).rejects.toBe(bug);
  });

  it('refuse a project on the other forge as UNAVAILABLE, searching neither', async () => {
    m.cliStatus.mockResolvedValue('signed-out');
    await expect(searchProjectGithubIssues(ado, '')).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(m.searchAdoWorkItems).not.toHaveBeenCalled();
    await expect(searchProjectAdoWorkItems(github, '')).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    expect(m.searchGithubIssues).not.toHaveBeenCalled();
    expect(m.cliStatus).not.toHaveBeenCalled();
  });
});

describe('getIssue', () => {
  it("reads a work item's detail, its failure coded", async () => {
    m.getAdoWorkItemDetail.mockRejectedValue(new AdoRequestError('not found', 404));
    await expect(getIssue(ado, 9)).rejects.toMatchObject({ code: 'REMOTE' });
    expect(m.getAdoWorkItemDetail).toHaveBeenCalledWith(access, 9);
  });
});

describe('getLinkedIssue', () => {
  it('reads a GitHub issue as a task links it', async () => {
    m.getGithubIssue.mockResolvedValue(issue);
    expect(await getLinkedIssue(github, 7)).toEqual({
      provider: 'github',
      id: 7,
      title: 'Bug',
      url: 'https://github.com/o/r/issues/7',
      labels: ['bug'],
      body: 'b',
    });
    expect(m.getGithubIssue).toHaveBeenCalledWith('/repo', 7);
  });
});
