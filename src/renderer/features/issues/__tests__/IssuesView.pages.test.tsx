// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ISSUE_FILTER, type IssueAsk, type IssueSummary } from '@shared/issues';
import type { LinkedItem } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';

/* The view over 60 open issues, #60 the newest, as main pages them. */

vi.mock('@renderer/features/conversation/browser', () => ({ typeIntoTask: vi.fn() }));

const { IssuesView } = await import('../IssuesView');
const { issueDetail, issueList, useIssueRows } = await import('../issueStore');
const { setIssueFilter, useIssueFilters } = await import('../issueFilters');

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

/** How many of them are left: the oldest close first. */
let left = ALL.length;
/** How long main takes to answer. */
let answerMs = 0;
const list = vi.fn(async ({ page }: IssueAsk) => {
  const issues = ALL.slice(0, left);
  await new Promise((r) => setTimeout(r, answerMs));
  return {
    success: true,
    data: { issues: issues.slice((page - 1) * 25, page * 25), total: left, capped: false },
  };
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  left = ALL.length;
  answerMs = 0;
  list.mockClear();
  issueList.clear();
  issueDetail.clear();
  useIssueFilters.setState({ byProject: {} });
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

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Past what a press waits before it asks, the answer, and what that sets off
 *  in turn: a render's own timers start only once its `act` is over. */
const settle = async () => {
  for (let i = 0; i < 4; i++) await wait(500);
};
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
    const { rerender } = render(view());
    await settle();
    await press('Next page');
    rerender(view('crash'));
    await settle();
    expect(list.mock.calls.at(-1)![0]).toMatchObject({ query: 'crash', page: 1 });
    expect(screen.getByText('Page 1 of 3')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Linked to this task' })).toBeNull();
  });

  it('never leaves the listing as it shrinks and grows under the page shown', async () => {
    await show();
    await press('Next page');
    await press('Next page');
    left = 50;
    await press('Refresh issues');
    expect(screen.getByText('Page 2 of 2')).toBeTruthy();
    expect(titles()).toEqual(ALL.slice(25, 50).map((i) => i.title));
    await press('Refresh issues');
    expect(titles()).toHaveLength(25);
    left = 60;
    await press('Refresh issues');
    expect(screen.getByText('Page 3 of 3')).toBeTruthy();
    expect(titles()).toEqual(ALL.slice(50).map((i) => i.title));
  });

  it("turns no further than the latest count, whatever a page's own older answer says", async () => {
    await show();
    await press('Next page');
    await press('Next page');
    left = 50;
    answerMs = 500;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh issues' }));
    await wait(600);
    // Page 2 shows as last read, of three pages, while it is read again.
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await settle();
    expect(screen.getByText('Page 2 of 2')).toBeTruthy();
    expect(titles()).toEqual(ALL.slice(25, 50).map((i) => i.title));
  });

  it('asks once for pages turned in a row, for the last of them', async () => {
    await show();
    list.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Page 3 of 3')).toBeTruthy();
    await settle();
    expect(list.mock.calls.map(([ask]) => ask.page)).toEqual([3]);
  });

  it('starts a changed filter on its first page, one it was on before too, but not a cleared search', async () => {
    const { rerender } = render(view());
    await settle();
    await press('Next page');
    rerender(view('crash'));
    await settle();
    rerender(view());
    await settle();
    expect(screen.getByText('Page 2 of 3')).toBeTruthy();
    for (const state of ['closed', 'open'] as const) {
      act(() => setIssueFilter('p1', { ...DEFAULT_ISSUE_FILTER, state }));
      await settle();
      expect(screen.getByText('Page 1 of 3')).toBeTruthy();
    }
  });

  it('asks nothing more of a search on its second page as another is typed', async () => {
    const { rerender } = render(view('crash'));
    await settle();
    await press('Next page');
    list.mockClear();
    rerender(view('crashe'));
    await wait(150);
    rerender(view('crashes'));
    // The page has held still by now, the text not yet; `act` renders only as it ends.
    await wait(100);
    await settle();
    expect(list.mock.calls.map(([{ query, page }]) => [query, page])).toEqual([['crashes', 1]]);
  });
});
