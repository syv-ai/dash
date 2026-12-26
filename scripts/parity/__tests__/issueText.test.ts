import { describe, expect, it } from 'vitest';
import { issueText } from '../issueText.mjs';

const SAME = { notRecorded: [], failedTests: [], unread: [], lists: '', screens: '', frames: '' };

describe('issueText', () => {
  it('has nothing to say about a recording that is the same', () => {
    expect(issueText(SAME)).toBeNull();
  });

  it('reports a scenario that no longer runs, though no screen changed', () => {
    expect(issueText({ ...SAME, notRecorded: ['failed plan: Never saw it'] })).toContain(
      'failed plan: Never saw it',
    );
  });

  it('stays under the length GitHub takes, and says what it cut', () => {
    const diff = '+ line\n'.repeat(20_000);
    const text = issueText({ ...SAME, lists: diff, screens: diff, frames: diff });
    expect(text?.length).toBeLessThan(65_536);
    expect(text).toContain('screens.diff');
  });
});
