import { describe, expect, it } from 'vitest';
import type { IssueComment } from '@shared/issues';
import { shownComments } from '../shownComments';

const comment = (id: string, chars: number): IssueComment => ({
  id,
  author: 'ann',
  createdAt: '2026-12-20T12:00:00Z',
  body: 'x'.repeat(chars),
});
const ids = (r: { comments: IssueComment[] }) => r.comments.map((c) => c.id);

describe('shownComments', () => {
  it('shows every comment that fits, with the earlier ones the forge left out', () => {
    const detail = {
      body: 'b'.repeat(10),
      sections: [],
      comments: [comment('a', 10), comment('b', 10)],
      earlierComments: 4,
    };
    const shown = shownComments(detail, 30);
    expect(ids(shown)).toEqual(['a', 'b']);
    expect(shown.earlier).toBe(4);
  });

  it('counts the body and sections first, and leaves out the oldest past the budget', () => {
    const detail = {
      body: 'b'.repeat(10),
      sections: [{ heading: 'Acceptance criteria', body: 's'.repeat(10) }],
      comments: [comment('a', 5), comment('b', 10), comment('c', 10)],
      earlierComments: 2,
    };
    const shown = shownComments(detail, 40);
    expect(ids(shown)).toEqual(['b', 'c']);
    expect(shown.earlier).toBe(3);
  });

  it('shows no comment when the body alone spends the budget', () => {
    const detail = {
      body: 'b'.repeat(50),
      sections: [],
      comments: [comment('a', 1)],
      earlierComments: 0,
    };
    expect(shownComments(detail, 40)).toEqual({ comments: [], earlier: 1 });
  });

  it('stops at the first comment that does not fit, so what it shows has no gap', () => {
    const detail = {
      body: '',
      sections: [],
      comments: [comment('a', 1), comment('b', 30), comment('c', 10)],
      earlierComments: 0,
    };
    expect(ids(shownComments(detail, 20))).toEqual(['c']);
  });
});
