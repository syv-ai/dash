import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { IssueDetail } from '@shared/issues';
import type { ResourceState } from '@renderer/platform';
import { find } from '@renderer/ui/__tests__/helpers/markup';
import type { IssueRow } from '../issueRows';

/*
 * A card as static markup: its head is the row a press toggles, and it
 * opens to the item's text. That the text sits outside what a press
 * toggles, to select and copy, and its toggle and menu, are checked over
 * CDP (scripts/smoke/issues.mjs).
 */

const read = vi.hoisted(() => ({ state: null as ResourceState<unknown> | null }));
// Server rendering has no external-store snapshot: the detail as the test sets it.
vi.mock('@renderer/platform', async (actual) => ({
  ...(await actual<typeof import('@renderer/platform')>()),
  useResource: (_resource: unknown, key: unknown) =>
    key === null || !read.state ? { status: 'idle', data: undefined } : read.state,
  useMinuteClock: () => Date.parse('2026-12-21T12:00:00Z'),
}));
vi.mock('@renderer/features/terminal/browser', () => ({ typeIntoTask: vi.fn() }));

const { IssueCard } = await import('../IssueCard');
const { ISSUE_WORDS } = await import('../issueRows');

const row: IssueRow = {
  provider: 'github',
  id: 3,
  title: 'Crash on start',
  url: 'https://github.com/acme/app/issues/3',
  open: true,
  state: 'Open',
  labels: [],
  assignees: [],
  linked: false,
};
const detail: IssueDetail = {
  ...row,
  state: 'Closed',
  open: false,
  body: 'It crashes on start.',
  sections: [],
  comments: [{ id: 'c1', author: 'ann', createdAt: '2026-12-20T12:00:00Z', body: 'Same here.' }],
  earlierComments: 0,
};

const card = (expanded: boolean, text: IssueDetail = detail) => {
  read.state = { data: text, error: undefined, status: 'ready', stale: false };
  return createElement(IssueCard, {
    issue: row,
    projectId: 'p1',
    words: ISSUE_WORDS.issues,
    row: {} as never,
    expanded,
    adding: false,
    onToggle: () => {},
    actions: { reference: () => {}, addToPrompt: () => {} },
  });
};
const html = (expanded: boolean, text?: IssueDetail) => renderToStaticMarkup(card(expanded, text));
const toggle = (expanded: boolean) => find(card(expanded), (t) => 'aria-expanded' in t.attrs);

describe('IssueCard', () => {
  it('opens to its text and comments under a head named by its title alone', () => {
    expect(toggle(false).attrs['aria-expanded']).toBe('false');
    expect(html(false)).not.toContain('It crashes on start.');
    expect(toggle(true).attrs['aria-expanded']).toBe('true');
    expect(html(true)).toContain('>Crash on start</button>');
    expect(html(true)).toContain('It crashes on start.');
    expect(html(true)).toContain('Same here.');
  });

  it('heads with the state its row has: the text read is no fresher word on it', () => {
    const mark = find(card(true), (t) => t.attrs['aria-label']?.endsWith(' issue') ?? false);
    expect(mark.attrs['aria-label']).toBe('Open issue');
  });

  it('points to the forge for the comments past what it renders at once', () => {
    const long = { ...detail.comments[0]!, id: 'c0', body: `Long ${'x'.repeat(60_000)}` };
    const shown = html(true, {
      ...detail,
      comments: [long, ...detail.comments],
      earlierComments: 2,
    });
    expect(shown).not.toContain('Long ');
    expect(shown).toContain('Same here.');
    expect(shown).toContain('3 earlier comments on GitHub');
  });
});
