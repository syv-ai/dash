import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PullRequestInfo } from '@shared/pr';
import { BranchPrLabel } from '../BranchPrLabel';
import type { BranchPrs } from '../prDetectionTargets';

// Fix CI (in PrBadge) types into a task's terminal: xterm needs a DOM.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({ sessionRegistry: {} }));

// The task header's PR label, as static markup; the offer's look and tooltip
// are checked over CDP (scripts/smoke/connectForge.mjs).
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
  it('offers to reconnect Azure DevOps on the PR button’s square, or to sign the Azure CLI in', () => {
    const signIn = label({ current: [], all: [], linked: [], unreachable: 'az-signed-out' });
    expect(signIn).toMatch(/<button[^>]*aria-label="Sign in to Azure DevOps"/);
    expect(signIn).toContain('aria-haspopup="dialog"');
    const reconnect = label({ current: [], all: [], linked: [], unreachable: 'reconnect' });
    expect(reconnect).toMatch(/<button[^>]*aria-label="Reconnect Azure DevOps"/);
  });

  it('offers to sign the GitHub CLI in, or install it, as a popover on the same square', () => {
    const signIn = label({ current: [], all: [], linked: [], unreachable: 'gh-signed-out' });
    expect(signIn).toMatch(/<button[^>]*aria-label="Sign in to GitHub"/);
    expect(signIn).toContain('aria-haspopup="dialog"');
    const install = label({ current: [], all: [], linked: [], unreachable: 'gh-missing' });
    expect(install).toMatch(/<button[^>]*aria-label="Install the GitHub CLI"/);
    expect(install).toContain('aria-haspopup="dialog"');
  });

  it('shows nothing for a branch with no PR, and the PR for one with', () => {
    expect(label({ current: [], all: [], linked: [] })).toBe('');
    expect(label(undefined)).toBe('');
    const html = label({ current: [pr], all: [pr], linked: [] });
    expect(html).toContain('aria-label="PR #7"');
    expect(html).not.toContain('Connect Azure DevOps');
  });
});
