// @vitest-environment happy-dom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ISSUE_FILTER, type IssueAsk, type IssueFilterOptions } from '@shared/issues';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';

/* The view's filter row, on a project with no item, and what it asks main. */

vi.mock('@renderer/features/conversation/browser', () => ({ typeIntoTask: vi.fn() }));

const { IssuesView } = await import('../IssuesView');
const { issueFilterOptions, issueList, useIssueRows } = await import('../issueStore');
const { setIssueFilter, useIssueFilters } = await import('../issueFilters');

const OPTIONS: IssueFilterOptions = {
  labels: [
    { name: 'bug', color: '#d73a4a' },
    { name: 'ui', color: '#ffffff' },
  ],
  people: ['ana'],
  kinds: ['Bug', 'Task'],
};
const list = vi.fn((_ask: IssueAsk) =>
  Promise.resolve({ success: true, data: { issues: [], total: 0, capped: false } }),
);
const options = vi.fn(() => Promise.resolve({ success: true, data: OPTIONS }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  list.mockClear();
  options.mockClear();
  issueList.clear();
  issueFilterOptions.clear();
  useIssueRows.setState({ expanded: {}, adding: {}, turned: {} });
  useIssueFilters.setState({ byProject: {} });
  Element.prototype.scrollIntoView = () => {};
  window.electronAPI = makeElectronApiMock({
    'issue:list': list,
    'issue:filterOptions': options,
  }) as unknown as typeof window.electronAPI;
});

/** Past what a pick waits before it asks: a render's own timers start only once its `act` is over. */
const settle = async () => {
  for (let i = 0; i < 3; i++) await act(() => vi.advanceTimersByTimeAsync(300));
};
const view = (kind: 'issues' | 'workItems' = 'issues', query = '') => (
  <IssuesView
    task={{ id: 't1', projectId: 'p1', linkedItems: null }}
    kind={kind}
    query={query}
    onQuery={() => {}}
  />
);
const show = async (kind?: 'issues' | 'workItems', query?: string) => {
  render(view(kind, query));
  await settle();
};
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settle();
};
/** Open the chip's menu (a menu opens on a key, a list on a press) and pick `choice`. */
const pick = async (chip: string, choice: string) => {
  const button = screen.getByRole('button', { name: chip });
  const menu = button.getAttribute('aria-haspopup') === 'menu';
  if (menu) fireEvent.keyDown(button, { key: 'Enter' });
  else fireEvent.click(button);
  await settle();
  fireEvent.click(screen.getByRole(menu ? 'menuitemradio' : 'option', { name: choice }));
  await settle();
};
afterEach(() => vi.useRealTimers());

const asked = () => list.mock.calls.at(-1)![0].filter;
/** Whether the row is unfolded: folded, only the app's CSS hides it. */
const unfolded = () =>
  screen.getByRole('button', { name: /^Filter / }).getAttribute('aria-pressed') === 'true';

describe("the Issues view's filters", () => {
  it('reads what there is to pick only once its row unfolds', async () => {
    await show();
    expect(options).not.toHaveBeenCalled();
    await press('Filter issues');
    expect(options).toHaveBeenCalledTimes(1);
  });

  it('asks for what each chip is set to, and says it on the chip', async () => {
    await show();
    await press('Filter issues');
    await pick('State: Open', 'Closed');
    await pick('Assigned to: Anyone', 'No one');
    await pick('Author: Anyone', 'ana');
    await pick('Label', 'bug');
    expect(asked()).toEqual({
      state: 'closed',
      assignee: 'none',
      author: { name: 'ana' },
      labels: ['bug'],
      kind: null,
    });
    for (const chip of ['Closed', 'Assigned to: No one', 'Author: ana', 'Label: bug']) {
      expect(screen.getByText(chip)).toBeTruthy();
    }
    expect(screen.queryByText('Type')).toBeNull();
  });

  it('offers work item types on Azure DevOps, and people only as it can ask for them', async () => {
    await show('workItems');
    await press('Filter work items');
    await pick('Type: Any type', 'Bug');
    expect(asked()).toEqual({ ...DEFAULT_ISSUE_FILTER, kind: 'Bug' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Assigned to: Anyone' }), {
      key: 'Enter',
    });
    const people = screen.getAllByRole('menuitemradio').map((row) => row.textContent);
    expect(people).toEqual(['Anyone', 'Me', 'No one']);
  });

  it('says on the State and Type chips what they are, set or not', async () => {
    await show('workItems');
    await press('Filter work items');
    await pick('State: Open', 'Closed');
    await pick('Type: Any type', 'Bug');
    expect(screen.getByRole('button', { name: 'State: Closed' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Type: Bug' })).toBeTruthy();
  });

  it('opens on the filter kept for the project, folded, its button counting it', async () => {
    setIssueFilter('p1', { ...DEFAULT_ISSUE_FILTER, assignee: 'me', labels: ['gone'] });
    await show();
    expect(asked()).toMatchObject({ assignee: 'me', labels: ['gone'] });
    expect(unfolded()).toBe(false);
    const toggle = screen.getByRole('button', { name: 'Filter issues, 2 set' });
    expect(toggle.textContent).toBe('2');
    fireEvent.click(toggle);
    await settle();
    // No longer among the forge's labels, yet still there to unpick.
    await pick('Label: gone', 'gone');
    expect(asked()).toEqual({ ...DEFAULT_ISSUE_FILTER, assignee: 'me' });
  });

  it('keeps the filters as its row folds, and clears them only when told to', async () => {
    await show();
    await press('Filter issues');
    expect(screen.queryByText('Clear filters')).toBeNull();
    await pick('Assigned to: Anyone', 'Me');
    await press('Filter issues, 1 set');
    expect(unfolded()).toBe(false);
    expect(asked().assignee).toBe('me');
    await press('Filter issues, 1 set');
    await press('Clear filters');
    expect(asked()).toEqual(DEFAULT_ISSUE_FILTER);
    expect(unfolded()).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filter issues' }));
  });

  it('offers to clear the filters where they leave none, its row folded', async () => {
    await show();
    expect(screen.getByText('No open issues')).toBeTruthy();
    act(() => setIssueFilter('p1', { ...DEFAULT_ISSUE_FILTER, assignee: 'me' }));
    await settle();
    const none = screen.getByText(/No issues match the filters/);
    fireEvent.click(within(none).getByRole('button', { name: 'Clear filters' }));
    await settle();
    expect(screen.getByText('No open issues')).toBeTruthy();
  });

  it("counts a search's matches by the state they are in", async () => {
    await show('issues', 'crash');
    expect(screen.getByText('0 open issues')).toBeTruthy();
  });

  it("names no state for a work item found by its number, which the filter doesn't hold back", async () => {
    await show('workItems', '#1234');
    expect(screen.getByText('0 work items')).toBeTruthy();
  });

  it('names the state of issues that match a number, which GitHub looks for as text', async () => {
    await show('issues', '#1234');
    expect(screen.getByText('0 open issues')).toBeTruthy();
  });

  it("drops people kept by name from when the project's remote was on GitHub", async () => {
    setIssueFilter('p1', {
      ...DEFAULT_ISSUE_FILTER,
      state: 'all',
      assignee: { name: 'ana' },
      author: { name: 'ana' },
    });
    await show('workItems');
    expect(asked()).toEqual({ ...DEFAULT_ISSUE_FILTER, state: 'all' });
    await press('Filter work items, 1 set');
    expect(screen.getByRole('button', { name: 'Assigned to: Anyone' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Author: Anyone' })).toBeTruthy();
  });

  it("drops a work item type kept from when the project's remote was on Azure DevOps", async () => {
    setIssueFilter('p1', { ...DEFAULT_ISSUE_FILTER, author: 'me', kind: 'Bug' });
    await show();
    expect(asked()).toEqual({ ...DEFAULT_ISSUE_FILTER, author: 'me' });
    await press('Filter issues, 1 set');
    await pick('Author: Me', 'ana');
    expect(useIssueFilters.getState().byProject.p1?.kind).toBeNull();
  });

  it('asks once for labels ticked in a row', async () => {
    await show();
    await press('Filter issues');
    list.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Label' }));
    await settle();
    fireEvent.click(screen.getByRole('option', { name: 'bug' }));
    fireEvent.click(screen.getByRole('option', { name: 'ui' }));
    await settle();
    expect(list.mock.calls.map(([ask]) => ask.filter.labels)).toEqual([['bug', 'ui']]);
  });

  it("says why the tags couldn't be read, the types still offered", async () => {
    options.mockResolvedValueOnce({
      success: true,
      data: {
        ...OPTIONS,
        labels: [],
        failed: { labels: 'The token may not read tags' },
      },
    });
    await show('workItems');
    await press('Filter work items');
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }));
    await settle();
    expect(screen.getByText('The token may not read tags')).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await settle();
    await pick('Type: Any type', 'Task');
    expect(asked().kind).toBe('Task');
  });

  it("says why the types couldn't be read, and reads them again as its row unfolds again", async () => {
    options.mockResolvedValueOnce({
      success: true,
      data: { ...OPTIONS, kinds: [], failed: { kinds: 'Timed out' } },
    });
    await show('workItems');
    await press('Filter work items');
    fireEvent.keyDown(screen.getByRole('button', { name: 'Type: Any type' }), { key: 'Enter' });
    await settle();
    expect(screen.getByText('Timed out')).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await settle();
    await press('Filter work items');
    await press('Filter work items');
    await pick('Type: Any type', 'Bug');
    expect(asked().kind).toBe('Bug');
    expect(options).toHaveBeenCalledTimes(2);
  });

  it("reads tags that couldn't be read again as its row unfolds again, and only those", async () => {
    options.mockResolvedValueOnce({
      success: true,
      data: { ...OPTIONS, labels: [], failed: { labels: 'Timed out' } },
    });
    await show('workItems');
    await press('Filter work items');
    await press('Filter work items');
    expect(options).toHaveBeenCalledTimes(1);
    await press('Filter work items');
    expect(options).toHaveBeenCalledTimes(2);
    await pick('Tag', 'bug');
    expect(asked().labels).toEqual(['bug']);
    await press('Filter work items, 1 set');
    await press('Filter work items, 1 set');
    expect(options).toHaveBeenCalledTimes(2);
  });

  it('shows a cut name in full on its chip', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
    setIssueFilter('p1', { ...DEFAULT_ISSUE_FILTER, labels: ['a label far too long for a chip'] });
    await show();
    await press('Filter issues, 1 set');
    fireEvent.pointerMove(screen.getByText('Label: a label far too long for a chip'));
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(screen.getByRole('tooltip').textContent).toBe('Label: a label far too long for a chip');
    vi.restoreAllMocks();
  });
});
