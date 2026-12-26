import { describe, expect, it } from 'vitest';
import { issueText, notRecorded } from '../issueText.mjs';

const SAME = { notRecorded: [], failedTests: [], unread: [], lists: '', screens: '', frames: '' };

describe('notRecorded', () => {
  it('names what failed, and what a recorder that crashed never got to', () => {
    const log = 'recorded plan\nfailed plan-two: Never saw it\n  a line of its screen\n';
    expect(notRecorded(log, ['plan', 'plan-two', 'mode'])).toEqual([
      'failed plan-two: Never saw it',
      'mode: the recorder stopped before it was done',
    ]);
    expect(notRecorded('recorded plan\n', ['plan'])).toEqual([]);
  });
});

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
