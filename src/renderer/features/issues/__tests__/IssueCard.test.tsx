// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ISSUE_FILTER, type IssueDetail } from '@shared/issues';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { IssueRow } from '../issueRows';

/*
 * A card on the item it is given and the text main answers. Where a press on
 * it lands (its text is to select, its head to toggle) and the fold's
 * movement are checked over CDP (scripts/smoke/issues.mjs).
 */

vi.mock('@renderer/features/conversation/browser', () => ({ typeIntoTask: vi.fn() }));

const { IssueCard } = await import('../IssueCard');
const { ISSUE_WORDS } = await import('../issueRows');
const { issueDetail, refreshIssues } = await import('../issueStore');

const row: IssueRow = {
  provider: 'github',
  id: 3,
  title: 'Crash on start',
  url: 'https://github.com/acme/app/issues/3',
  state: 'Open',
  phase: 'active',
  stateColor: null,
  labels: [],
  author: null,
  assignees: [],
  createdAt: '2026-12-16T12:00:00Z',
  pullRequests: [],
  linked: false,
  unlisted: false,
};
const detail: IssueDetail = {
  ...row,
  state: 'Closed',
  phase: 'completed',
  createdAt: '2026-12-16T12:00:00Z',
  body: 'It crashes on start.',
  sections: [],
  comments: [{ id: 'c1', author: 'ann', createdAt: '2026-12-20T12:00:00Z', body: 'Same here.' }],
  earlierComments: 0,
};

let answer: IssueDetail;
/** How often main was asked for an item's text. */
let reads: number;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-21T12:00:00Z') });
  answer = detail;
  reads = 0;
  issueDetail.clear();
  window.electronAPI = makeElectronApiMock({
    'issue:list': () =>
      Promise.resolve({ success: true, data: { issues: [], total: 0, capped: false } }),
    'issue:get': () => {
      reads++;
      return Promise.resolve({ success: true, data: answer });
    },
  }) as unknown as typeof window.electronAPI;
});
afterEach(() => void vi.useRealTimers());

function Card({ issue }: { issue: IssueRow }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <IssueCard
      issue={issue}
      projectId="p1"
      words={ISSUE_WORDS[issue.provider === 'ado' ? 'workItems' : 'issues']}
      row={{ ref: () => {}, 'data-key': '3', tabIndex: 0, onFocus: () => {} }}
      expanded={expanded}
      adding={false}
      onToggle={() => setExpanded((e) => !e)}
      actions={{ reference: () => {}, addToPrompt: () => {} }}
    />
  );
}

const show = async (over: Partial<IssueRow> = {}) => {
  await act(async () => void render(<Card issue={{ ...row, ...over }} />));
};
const head = () => screen.getByRole('button', { name: 'Crash on start' });
const press = () => act(async () => void fireEvent.click(head()));
const shown = () => document.body.textContent;

describe('an issue card', () => {
  it('unfolds to its text and comments, and folds with them still there to fold over', async () => {
    await show();
    expect(head().getAttribute('aria-expanded')).toBe('false');
    expect(shown()).not.toContain('It crashes on start.');
    await press();
    expect(head().getAttribute('aria-expanded')).toBe('true');
    expect(shown()).toContain('It crashes on start.');
    expect(shown()).toContain('Same here.');
    await press();
    expect(head().getAttribute('aria-expanded')).toBe('false');
    expect(shown()).toContain('It crashes on start.');
  });

  it('heads with the state it was listed with: the text read is no fresher word on it', async () => {
    await show();
    await press();
    expect(screen.getByLabelText('Open issue')).toBeTruthy();
  });

  it('points to the forge for the comments past what it renders at once', async () => {
    const long = { ...detail.comments[0]!, id: 'c0', body: `Long ${'x'.repeat(60_000)}` };
    answer = { ...detail, comments: [long, ...detail.comments], earlierComments: 2 };
    await show();
    await press();
    expect(shown()).not.toContain('Long ');
    expect(shown()).toContain('Same here.');
    expect(shown()).toContain('3 earlier comments on GitHub');
  });

  it('says who opened it, when, and who has it, each a link where the forge has a page for them', async () => {
    await show({
      author: { name: 'eve', url: 'https://github.com/eve' },
      assignees: [
        { name: 'ada', url: 'https://github.com/ada' },
        { name: 'Bo Li', url: null },
      ],
    });
    expect(shown()).toContain('eve opened 5d ago · Assigned to ada, Bo Li');
    const pages = ['eve', 'ada'].map((name) =>
      screen.getByRole('link', { name }).getAttribute('href'),
    );
    expect(pages).toEqual(['https://github.com/eve', 'https://github.com/ada']);
    expect(screen.queryByRole('link', { name: 'Bo Li' })).toBeNull();
  });

  it("leads a work item's facts with its type and state", async () => {
    await show({ provider: 'ado', kind: 'Bug', state: 'Active', stateColor: '#007acc' });
    expect(shown()).toContain('Bug · Active · Opened 5d ago');
    expect(screen.getByLabelText('Active Bug')).toBeTruthy();
  });

  it('shows its newest linked PR, with its state where the forge gives it, and counts the rest', async () => {
    const pr = { number: 12, url: 'https://github.com/acme/app/pull/12', state: 'merged' as const };
    await show({ pullRequests: [pr, { ...pr, number: 9 }, { ...pr, number: 8 }] });
    expect(screen.getByRole('link', { name: '#12' }).getAttribute('href')).toBe(pr.url);
    expect(screen.getByLabelText('merged pull request')).toBeTruthy();
    expect(shown()).toContain('#12+2');
  });

  it('shows three labels and counts the rest', async () => {
    await show({ labels: ['a1', 'b2', 'c3', 'd4'].map((name) => ({ name, color: '#ffffff' })) });
    expect(shown()).toContain('a1b2c3+1');
  });

  it('reads a linked item the listing lacks by itself, for the state its link has not', async () => {
    const link = { state: null, phase: null, createdAt: null, pullRequests: null, linked: true };
    await show({ ...link, unlisted: true });
    expect(screen.getByLabelText('Closed issue')).toBeTruthy();
    expect(shown()).toContain('This task');
    expect(shown()).toContain('Opened 5d ago');
  });

  it('is read again by a refresh while unfolded; folded, only as it opens again', async () => {
    const key = { projectId: 'p1', filter: DEFAULT_ISSUE_FILTER, query: '', page: 1 };
    const refresh = () => act(async () => refreshIssues(key));
    await show();
    await press();
    await refresh();
    expect(reads).toBe(2);
    await press();
    await refresh();
    expect(reads).toBe(2);
    answer = { ...detail, body: 'It still crashes.' };
    await press();
    expect(reads).toBe(3);
    expect(shown()).toContain('It still crashes.');
  });

  it('is read again as the listing drops it while folded, so its state is no older than that', async () => {
    answer = { ...detail, state: 'Open', phase: 'active' };
    const { rerender } = render(<Card issue={row} />);
    await press();
    await press();
    answer = detail;
    await act(async () => rerender(<Card issue={{ ...row, linked: true, unlisted: true }} />));
    expect(screen.getByLabelText('Closed issue')).toBeTruthy();
  });

  it('asks for nothing until opened when it was listed', async () => {
    await show();
    expect(issueDetail.fetching({ projectId: 'p1', id: 3 })).toBe(false);
    expect(issueDetail.get({ projectId: 'p1', id: 3 }).status).toBe('idle');
  });
});
