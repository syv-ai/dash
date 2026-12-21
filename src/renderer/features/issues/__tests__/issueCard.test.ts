import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { IssueDetail } from '@shared/issues';
import type { ResourceState } from '@renderer/platform';
import type { IssueRow } from '../issueRows';

/*
 * A card as static markup: its head is the row a press toggles, and the
 * text it shows under it sits outside that head, to select and copy. Its
 * toggle and menu are pressed over CDP (scripts/smoke/issues.mjs).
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

const card = (expanded: boolean) => {
  read.state = { data: detail, error: undefined, status: 'ready', stale: false };
  return renderToStaticMarkup(
    createElement(IssueCard, {
      issue: row,
      projectId: 'p1',
      words: ISSUE_WORDS.issues,
      row: {} as never,
      expanded,
      adding: false,
      onToggle: () => {},
      actions: { reference: () => {}, addToPrompt: () => {} },
    }),
  );
};

/** The markup of the element whose opening tag carries `marker`, to its closing tag. */
function element(html: string, marker: string): string {
  const start = html.lastIndexOf('<', html.indexOf(marker));
  const tag = /^<(\w+)/.exec(html.slice(start))![1]!;
  let depth = 0;
  const pattern = new RegExp(`<(/?)${tag}\\b`, 'g');
  pattern.lastIndex = start;
  for (let m = pattern.exec(html); m; m = pattern.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, html.indexOf('>', m.index) + 1);
  }
  throw new Error(`unclosed <${tag}>`);
}

describe('IssueCard', () => {
  it('shows its text under its head, outside what a press on the head toggles', () => {
    const html = card(true);
    const head = element(html, 'stretch-host');
    expect(head).toContain('Crash on start');
    expect(head).toContain('aria-expanded="true"');
    expect(html).toContain('It crashes on start.');
    expect(html).toContain('Same here.');
    expect(head).not.toContain('It crashes on start.');
    expect(head).not.toContain('Same here.');
  });

  it('heads with the state its row has: the text read is no fresher word on it', () => {
    expect(card(true)).toContain('aria-label="Open issue"');
  });
});
