import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ConnectionNeeded } from '@shared/pr';
import { ConnectForgeNote, connectForgeWhy } from '../ConnectForge';

// The offer says what its place can't list: pull requests unless it names
// another thing. As static markup: a CLI's offer reads its check over CDP.
const note = (unreachable: ConnectionNeeded, listed?: string) =>
  renderToStaticMarkup(createElement(ConnectForgeNote, { projectId: 'p1', unreachable, listed }));

describe('the offer to connect a forge', () => {
  it('names pull requests by default', () => {
    expect(note('reconnect')).toContain('so no pull requests to show.');
    expect(connectForgeWhy('gh-signed-out')).toContain("this project's pull requests");
  });

  it('names what its place lists, in its note as in its why', () => {
    expect(note('reconnect', 'work items')).toContain('so no work items to show.');
    expect(note('reconnect', 'work items')).not.toContain('pull requests');
    expect(connectForgeWhy('gh-signed-out', 'issues')).toContain("this project's issues");
  });
});
