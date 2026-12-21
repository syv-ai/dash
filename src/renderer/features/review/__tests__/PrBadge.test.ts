import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PullRequestInfo } from '@shared/pr';
import { tags } from '@renderer/ui/__tests__/helpers/markup';
import { PrBadge, PrCards, PrRow } from '../PrBadge';
import { badgePr } from '../badgePr';

// Fix CI types into a task's terminal: xterm needs a DOM.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({ sessionRegistry: {} }));

const pr = (ci: PullRequestInfo['ci']): PullRequestInfo => ({
  number: 7,
  title: 'Seven',
  url: 'u7',
  state: 'open',
  provider: 'ado',
  current: true,
  ci,
});
const row = (ci: PullRequestInfo['ci']) =>
  renderToStaticMarkup(createElement(PrRow, { pr: pr(ci), taskId: 't1' }));
const badge = (ci: PullRequestInfo['ci'], variant?: 'pill' | 'icon' | 'button') =>
  renderToStaticMarkup(createElement(PrBadge, { prs: [pr(ci)], taskId: 't1', variant }));

describe('a PR whose checks couldn’t be read', () => {
  it('says so in words, in no state’s colour, with no Fix CI', () => {
    const html = row('unknown');
    expect(html).toContain('open, checks couldn&#x27;t all be read');
    expect(html).not.toMatch(/state-fail|state-work/);
    expect(html).not.toContain('Fix CI');
  });

  it('reads apart from a PR with no checks on every badge, still and in no state’s colour', () => {
    for (const variant of ['pill', 'icon', 'button'] as const) {
      const unread = badge('unknown', variant);
      expect(unread).not.toBe(badge(null, variant));
      expect(unread).not.toMatch(/state-fail|state-work|animate-breathe/);
    }
  });

  it('reads apart from failing checks, which offer Fix CI', () => {
    const html = row('failing');
    expect(html).toContain('open, checks failing');
    expect(html).toContain('state-fail');
    expect(html).toContain('Fix CI for #7');
  });
});

/** The badge's list as a person reads it: its markup, each group's label in order,
 *  and the names of its Fix CI labels. */
function cards(current: PullRequestInfo[], all: PullRequestInfo[], linked: PullRequestInfo[] = []) {
  const list = createElement(PrCards, {
    shown: badgePr(current, all, linked)!,
    taskId: 't1',
    onDone: () => {},
  });
  const html = renderToStaticMarkup(list);
  const headings = new Map(
    [...html.matchAll(/<h3 id="([^"]*)"[^>]*>([^<]*)<\/h3>/g)].map(([, id, text]) => [id, text]),
  );
  const found = tags(list);
  return {
    html,
    labels: found
      .filter((t) => t.attrs.role === 'group')
      .map((t) => headings.get(t.attrs['aria-labelledby'] ?? '')),
    fixCi: found
      .filter((t) => t.name === 'button' && t.attrs['aria-label']?.startsWith('Fix CI'))
      .map((t) => t.attrs['aria-label']),
  };
}

const listed = (n: number, over: Partial<PullRequestInfo> = {}): PullRequestInfo => ({
  ...pr('passing'),
  number: n,
  title: `PR ${n}`,
  url: `u${n}`,
  ...over,
});

describe('the PR badge’s list', () => {
  it('lists the branch’s PRs, then those linked to the task, each under its label', () => {
    const list = cards([], [listed(3, { state: 'merged', current: false })], [listed(9)]);
    expect(list.labels).toEqual(['PRs from this branch', 'PRs linked to this task']);
    expect(list.html.indexOf('PR 3')).toBeLessThan(list.html.indexOf('PR 9'));
  });

  it('leaves out a group with no PRs', () => {
    expect(cards([listed(1)], [listed(1)]).labels).toEqual(['PRs from this branch']);
  });

  it('puts a "Fix CI" label on the card of a PR whose checks fail, and on no other', () => {
    const list = cards(
      [listed(2, { ci: 'failing' })],
      [
        listed(2, { ci: 'failing' }),
        listed(4, { ci: 'unknown' }),
        listed(5),
        listed(6, { state: 'merged', current: false, ci: 'failing' }),
      ],
    );
    expect(list.fixCi).toEqual(['Fix CI for #2']);
    expect(list.html).toContain('>Fix CI</button>');
  });

  it('says a PR’s state in words on its card', () => {
    const { html } = cards([listed(4, { ci: 'unknown' })], [listed(4, { ci: 'unknown' })]);
    expect(html).toContain('open, checks couldn&#x27;t all be read');
    expect(html).not.toContain('Fix CI');
  });
});
