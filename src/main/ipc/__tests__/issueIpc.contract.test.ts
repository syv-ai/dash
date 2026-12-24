import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ISSUE_FILTER } from '@shared/issues';
import type { InvokeChannel } from '@shared/ipc/contracts';

const m = vi.hoisted(() => ({
  getIssue: vi.fn(),
  getIssueFilterOptions: vi.fn(),
  getLinkedIssue: vi.fn(),
  listIssues: vi.fn(),
  linkTaskItems: vi.fn(),
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/services/forge', () => ({
  getIssue: m.getIssue,
  getIssueFilterOptions: m.getIssueFilterOptions,
  getLinkedIssue: m.getLinkedIssue,
  listIssues: m.listIssues,
}));
vi.mock('@main/services/tasks', () => ({ linkTaskItems: m.linkTaskItems }));
vi.mock('@main/db', () => ({
  databaseService: {
    getProject: (id: string) =>
      id === 'p1' ? { id: 'p1', path: '/r', gitRemote: 'https://github.com/o/r' } : undefined,
    getTask: (id: string) => (id === 't1' ? { id: 't1', projectId: 'p1' } : undefined),
  },
}));

import { ipcMain } from 'electron';
import { registerIssueIpc } from '../issueIpc';

registerIssueIpc();
const handlers = new Map(
  vi.mocked(ipcMain.handle).mock.calls.map(([ch, fn]) => [ch, fn as (...a: unknown[]) => unknown]),
);
const invoke = (channel: InvokeChannel, ...args: unknown[]) => handlers.get(channel)!({}, ...args);

const project = expect.objectContaining({ id: 'p1', path: '/r' });
const item = { provider: 'github', id: 7, title: 'Bug', url: 'https://github.com/o/r/issues/7' };

beforeEach(() => vi.clearAllMocks());

describe('issue:link', () => {
  it("reads the issue on the task's project itself and links it to the task", async () => {
    m.getLinkedIssue.mockResolvedValue(item);
    expect(await invoke('issue:link', { taskId: 't1', id: 7 })).toEqual({ success: true });
    expect(m.getLinkedIssue).toHaveBeenCalledWith(project, 7);
    expect(m.linkTaskItems).toHaveBeenCalledWith('t1', [item]);
  });

  it("links nothing when the issue can't be read, answering its code", async () => {
    const { IpcError } = await import('@main/utils/errors');
    m.getLinkedIssue.mockRejectedValue(
      new IpcError("The GitHub CLI isn't signed in", 'GH_SIGNED_OUT'),
    );
    expect(await invoke('issue:link', { taskId: 't1', id: 7 })).toMatchObject({
      success: false,
      code: 'GH_SIGNED_OUT',
    });
    expect(m.linkTaskItems).not.toHaveBeenCalled();
  });

  it('refuses a task Dash does not have', async () => {
    expect(await invoke('issue:link', { taskId: 'nope', id: 7 })).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    });
    expect(m.getLinkedIssue).not.toHaveBeenCalled();
  });
});

describe('issue:list and issue:get', () => {
  it("read the named project's issues", async () => {
    const page = { issues: [], total: 0, capped: false };
    const ask = { query: 'crash', filter: DEFAULT_ISSUE_FILTER, page: 2 };
    m.listIssues.mockResolvedValue(page);
    m.getIssue.mockResolvedValue({ id: 7 });
    expect(await invoke('issue:list', { projectId: 'p1', ...ask })).toEqual({
      success: true,
      data: page,
    });
    expect(m.listIssues).toHaveBeenCalledWith(project, ask);
    expect(await invoke('issue:get', { projectId: 'p1', id: 7 })).toEqual({
      success: true,
      data: { id: 7 },
    });
    expect(m.getIssue).toHaveBeenCalledWith(project, 7);
  });

  it("refuses a page the forges' listings don't reach", async () => {
    for (const page of [0, 41]) {
      const ask = { projectId: 'p1', query: '', filter: DEFAULT_ISSUE_FILTER, page };
      expect(await invoke('issue:list', ask)).toMatchObject({
        success: false,
        code: 'VALIDATION',
      });
    }
    expect(m.listIssues).not.toHaveBeenCalled();
  });

  it("read what the named project's issues can be filtered by", async () => {
    m.getIssueFilterOptions.mockResolvedValue({ labels: [], people: ['ana'], kinds: [] });
    expect(await invoke('issue:filterOptions', { projectId: 'p1' })).toMatchObject({
      success: true,
      data: { people: ['ana'] },
    });
    expect(m.getIssueFilterOptions).toHaveBeenCalledWith(project);
  });

  it('refuses an id that is no issue number', async () => {
    expect(await invoke('issue:get', { projectId: 'p1', id: -1 })).toMatchObject({
      success: false,
      code: 'VALIDATION',
    });
  });
});
