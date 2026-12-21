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
const pill = (ci: PullRequestInfo['ci']) =>
  renderToStaticMarkup(createElement(PrBadge, { prs: [pr(ci)], taskId: 't1' }));

describe('a PR whose checks couldn’t be read', () => {
  it('says so in neutral ink, with its icon in its open state’s colour and no Fix CI', () => {
    const html = row('unknown');
    expect(html).toContain('text-ink-2">open, checks couldn&#x27;t be read</span>');
    expect(html).not.toMatch(/state-fail|state-work/);
    expect(html).toContain('text-state-idle');
    expect(html).not.toContain('Fix CI');
  });

  it('keeps its pill still and uncoloured by checks, as one with none', () => {
    expect(pill('unknown')).toBe(pill(null));
    expect(pill('pending')).toContain('animate-breathe');
  });

  it('reads apart from failing checks, which offer Fix CI', () => {
    const html = row('failing');
    expect(html).toContain('text-state-fail">open, checks failing</span>');
    expect(html).toContain('Fix CI for #7');
  });
});
