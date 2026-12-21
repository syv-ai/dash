import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PullRequestInfo } from '@shared/pr';
import { PrBadge, PrRow } from '../PrBadge';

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
    expect(html).toContain('open, checks couldn&#x27;t be read');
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
