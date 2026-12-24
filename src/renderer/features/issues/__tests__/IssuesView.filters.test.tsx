// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ISSUE_FILTER, type IssueAsk, type IssueFilterOptions } from '@shared/issues';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';

/* The view's filter row, on a project with no item, and what it asks main. */

vi.mock('@renderer/features/terminal/browser', () => ({ typeIntoTask: vi.fn() }));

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

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const show = async (kind: 'issues' | 'workItems' = 'issues') => {
  render(
    <IssuesView
      task={{ id: 't1', projectId: 'p1', linkedItems: null }}
      kind={kind}
      query=""
      onQuery={() => {}}
    />,
  );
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
const asked = () => list.mock.calls.at(-1)![0].filter;
const group = () => screen.queryByRole('group', { name: 'Filters' });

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
    await pick('Open', 'Closed');
    await pick('Assigned to', 'No one');
    await pick('Author', 'ana');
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
    await pick('Type', 'Bug');
    expect(asked()).toEqual({ ...DEFAULT_ISSUE_FILTER, kind: 'Bug' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Assigned to' }), { key: 'Enter' });
    const people = screen.getAllByRole('menuitemradio').map((row) => row.textContent);
    expect(people).toEqual(['Anyone', 'Me', 'No one']);
  });

  it('opens on the filter kept for the project, its row unfolded', async () => {
    setIssueFilter('p1', { labels: ['gone'] });
    await show();
    expect(asked().labels).toEqual(['gone']);
    expect(group()).toBeTruthy();
    // No longer among the forge's labels, yet still there to unpick.
    await pick('Label: gone', 'gone');
    expect(asked()).toEqual(DEFAULT_ISSUE_FILTER);
    expect(group()).toBeTruthy();
  });

  it('says the filters may be why there are none, and clears them', async () => {
    await show();
    expect(screen.getByText('No open issues')).toBeTruthy();
    setIssueFilter('p1', { assignee: 'me' });
    await settle();
    expect(screen.getByText(/No issues match the filters/)).toBeTruthy();
    await press('Clear filters');
    expect(asked()).toEqual(DEFAULT_ISSUE_FILTER);
    expect(screen.getByText('No open issues')).toBeTruthy();
  });
});
