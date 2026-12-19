import { describe, expect, it } from 'vitest';
import { prSearchCount, prSearchMatch } from '../prSearch';

const pr = {
  number: 42,
  title: 'Rewrite the parser',
  author: 'ada',
  headRefName: 'feat/parser',
  baseRefName: 'main',
};
const comment = (author: string, body: string) => ({ author, body }) as never;
const details = {
  body: 'This moves the tokenizer out.',
  conversation: [comment('grace', 'Looks good, but the lexer?')],
  threads: [{ path: 'src/lexer/scan.ts', comments: [comment('linus', 'Nit: naming')] }] as never,
};

describe('prSearchMatch', () => {
  it('marks the title, and matches the number with nothing more to say', () => {
    expect(prSearchMatch(pr, null, 'PARSER')).toEqual({
      title: [{ start: 12, end: 18 }],
      where: null,
    });
    expect(prSearchMatch(pr, null, '#42')).toEqual({ title: [], where: null });
  });

  it('says where else it matched: author, branch, description, comment, file', () => {
    const where = (q: string) => prSearchMatch({ ...pr, title: 'Other' }, details, q)?.where?.label;
    expect(where('ada')).toBe('author');
    expect(where('main')).toBe('branch');
    expect(where('tokenizer')).toBe('in description');
    expect(where('lexer?')).toBe('in a comment by grace');
    expect(where('naming')).toBe('in a comment by linus');
    expect(where('scan.ts')).toBe('in file');
  });

  it('cuts the text round the match for the card’s line', () => {
    const match = prSearchMatch({ ...pr, title: 'Other' }, details, 'tokenizer');
    const { text, ranges } = match!.where!.snippet;
    expect(text.slice(ranges[0]!.start, ranges[0]!.end)).toBe('tokenizer');
  });

  it('is null where nothing holds the query, details not yet read or read', () => {
    expect(prSearchMatch(pr, null, 'tokenizer')).toBeNull();
    expect(prSearchMatch(pr, details, 'nowhere')).toBeNull();
  });
});

describe('prSearchCount', () => {
  it('says how many PRs’ text it could not search yet, as their details are still being read', () => {
    expect(prSearchCount(2, 0)).toBe('2 pull requests');
    expect(prSearchCount(1, 3)).toBe('1 pull request · 3 not read yet');
  });
});
