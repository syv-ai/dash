import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PullRequestInfo } from '@shared/types';
import { BranchPrLabel } from '../ConnectAdo';
import type { BranchPrs } from '../prDetectionTargets';

// Fix CI (in PrBadge) types into a task's terminal: xterm needs a DOM.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({ sessionRegistry: {} }));

// The task header's PR label, as static markup: what a click opens (the
// "Connect Azure DevOps" dialog) is checked over CDP.
const pr: PullRequestInfo = {
  number: 7,
  title: 'Seven',
  url: 'u7',
  state: 'open',
  provider: 'ado',
  current: true,
};
const label = (prs: BranchPrs | undefined) =>
  renderToStaticMarkup(createElement(BranchPrLabel, { prs, projectId: 'p1', taskId: 't1' }));

describe('BranchPrLabel', () => {
  it('offers to connect Azure DevOps when the project has no connection', () => {
    const html = label({ current: [], all: [], unreachable: 'not-configured' });
    expect(html).toMatch(/<button[^>]*>Connect Azure DevOps<\/button>/);
  });

  it('shows nothing for a branch with no PR, and the PR for one with', () => {
    expect(label({ current: [], all: [] })).toBe('');
    expect(label(undefined)).toBe('');
    const html = label({ current: [pr], all: [pr] });
    expect(html).toContain('aria-label="PR #7"');
    expect(html).not.toContain('Connect Azure DevOps');
  });
});
