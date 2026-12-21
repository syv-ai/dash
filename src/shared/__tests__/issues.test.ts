import { describe, expect, it } from 'vitest';
import { issuePromptContext, issueReference, type IssueDetail } from '../issues';

const issue = (over: Partial<IssueDetail> = {}): IssueDetail => ({
  provider: 'github',
  id: 12,
  title: 'Login fails',
  url: 'https://github.com/o/r/issues/12',
  open: true,
  state: 'Open',
  labels: ['bug', 'auth'],
  assignees: ['ada'],
  body: 'Steps to reproduce.',
  sections: [],
  comments: [
    { id: 'c1', author: 'bob', createdAt: '2026-12-01T10:00:00Z', body: 'Seen it too.' },
    { id: 'c2', author: 'ada', createdAt: '2026-12-02T09:00:00Z', body: 'On it.' },
  ],
  earlierComments: 0,
  ...over,
});

describe('issueReference', () => {
  it('names an issue and a work item by #id', () => {
    expect(issueReference({ provider: 'github', id: 7 })).toBe('#7');
    expect(issueReference({ provider: 'ado', id: 4211 })).toBe('#4211');
  });
});

describe('issuePromptContext', () => {
  it('gives the heading, meta, URL, body and comments oldest first', () => {
    expect(issuePromptContext(issue())).toBe(
      [
        'Issue #12: Login fails\nState: Open · Labels: bug, auth · Assignees: ada\nURL: https://github.com/o/r/issues/12',
        'Steps to reproduce.',
        'Comments:\n\nbob, 2026-12-01:\nSeen it too.\n\nada, 2026-12-02:\nOn it.',
      ].join('\n\n'),
    );
  });

  it("heads a work item with its kind and gives its sections, leaving out what's empty", () => {
    const text = issuePromptContext(
      issue({
        provider: 'ado',
        kind: 'User Story',
        state: 'Active',
        labels: [],
        assignees: [],
        body: '',
        sections: [
          { heading: 'Acceptance criteria', body: '- It works' },
          { heading: 'Repro steps', body: ' ' },
        ],
        comments: [],
      }),
    );
    expect(text).toBe(
      'User Story #12: Login fails\nState: Active\nURL: https://github.com/o/r/issues/12\n\nAcceptance criteria:\n- It works',
    );
  });

  it('says where the rest is when the forge held back older comments', () => {
    expect(issuePromptContext(issue({ earlierComments: 3 }))).toMatch(
      /On it\.\n\nSome of it was left out here; the full text is at https:\/\/github\.com\/o\/r\/issues\/12$/,
    );
  });

  it('cuts whole comments oldest first to fit, and says so', () => {
    const long = issue({
      comments: [
        { id: 'c0', author: 'bob', createdAt: '2026-12-01T10:00:00Z', body: 'x'.repeat(500) },
        ...issue().comments,
      ],
    });
    const full = issuePromptContext(long);
    const text = issuePromptContext(long, full.length - 100);
    expect(text).not.toContain('xxx');
    expect(text).toContain('bob, 2026-12-01:\nSeen it too.\n\nada, 2026-12-02:\nOn it.');
    expect(text).toContain('Steps to reproduce.');
    expect(text).toMatch(/On it\.\n\nSome of it was left out here; the full text is at \S+$/);
    expect(text.length).toBeLessThanOrEqual(full.length - 100);
  });

  it('cuts the body once no comment is left, never inside a surrogate pair', () => {
    const body = '😀'.repeat(400);
    // Both parities, so one of them lands the cut between a pair's halves.
    for (const cap of [500, 501]) {
      const text = issuePromptContext(issue({ body, comments: [] }), cap);
      expect(text.length).toBeLessThanOrEqual(cap);
      expect(text).toMatch(/😀…\n\nSome of it was left out here/);
    }
  });

  it('never goes past the cap, however long the heading', () => {
    const text = issuePromptContext(issue({ title: 'x'.repeat(1000) }), 200);
    expect(text.length).toBeLessThanOrEqual(200);
  });
});
