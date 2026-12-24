// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IssueSummary } from '@shared/issues';
import type { LinkedItem } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';

/* The view over 60 open issues, #60 the newest, as main pages them. */

vi.mock('@renderer/features/terminal/browser', () => ({ typeIntoTask: vi.fn() }));

const { IssuesView } = await import('../IssuesView');
const { issueDetail, issueList, useIssueRows } = await import('../issueStore');

const issue = (id: number): IssueSummary => ({
  provider: 'github',
  id,
  title: `Issue ${id}`,
  url: `https://github.com/acme/app/issues/${id}`,
  state: 'Open',
  phase: 'active',
  stateColor: null,
  labels: [],
  author: null,
  assignees: [],
  createdAt: '2026-12-01T10:00:00Z',
  pullRequests: [],
});
const ALL = Array.from({ length: 60 }, (_, i) => issue(60 - i));
/** Linked to the task: one on the first page, one on the second. */
const linkedItems = [60, 30].map(
  (id): LinkedItem => ({ provider: 'github', id, title: `Issue ${id}`, url: '', labels: [] }),
);

const list = vi.fn(({ page }: { projectId: string; query: string; page: number }) =>
  Promise.resolve({
    success: true,
    data: { issues: ALL.slice((page - 1) * 25, page * 25), total: 60, capped: false },
  }),
);

beforeEach(() => {
  list.mockClear();
  issueList.clear();
  issueDetail.clear();
  useIssueRows.setState({ expanded: {}, adding: {}, turned: {} });
  window.electronAPI = makeElectronApiMock({
    'issue:list': list,
    'issue:get': ({ id }: { id: number }) =>
      Promise.resolve({
        success: true,
        data: { ...issue(id), body: '', sections: [], comments: [], earlierComments: 0 },
      }),
  }) as unknown as typeof window.electronAPI;
});
afterEach(() => vi.useRealTimers());

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settle();
};
const titles = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
const view = (query = '') => (
  <IssuesView
    task={{ id: 't1', projectId: 'p1', linkedItems }}
    kind="issues"
    query={query}
    onQuery={() => {}}
  />
);
const show = async () => {
  render(view());
  await settle();
};

describe('IssuesView in pages', () => {
  it('counts every page, and lists the one turned to', async () => {
    await show();
    expect(screen.getByText('60 open issues')).toBeTruthy();
    await press('Next page');
    await press('Next page');
    expect(screen.getByText('Page 3 of 3')).toBeTruthy();
    expect(titles()).toEqual(ALL.slice(50).map((i) => i.title));
  });

  it("leads its first page alone with the task's linked items", async () => {
    await show();
    expect(screen.getByRole('heading', { name: 'Linked to this task' })).toBeTruthy();
    expect(titles().slice(0, 3)).toEqual(['Issue 60', 'Issue 30', 'Issue 59']);
    await press('Next page');
    expect(screen.queryByRole('heading', { name: 'Linked to this task' })).toBeNull();
    expect(titles().filter((title) => title === 'Issue 30')).toHaveLength(1);
    expect(screen.getAllByText('This task')).toHaveLength(1);
  });

  it('refreshes the page it shows', async () => {
    await show();
    await press('Next page');
    list.mockClear();
    await press('Refresh issues');
    expect(list.mock.calls.map(([ask]) => ask.page)).toEqual([2]);
  });

  it("starts a search on its matches' first page", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const { rerender } = render(view());
    await wait(0);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await wait(0);
    rerender(view('crash'));
    await wait(500);
    expect(list.mock.calls.at(-1)![0]).toMatchObject({ query: 'crash', page: 1 });
    expect(screen.getByText('Page 1 of 3')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Linked to this task' })).toBeNull();
  });
});
