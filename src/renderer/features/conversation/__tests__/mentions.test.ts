import { describe, expect, it } from 'vitest';
import { MENTION, mentionable, mentionAt } from '../mentions';

const agent = (name: string) => ({ name, description: '', source: 'builtin' as const });
const source = mentionable(
  {
    files: ['CLAUDE.md', 'docs/my notes.md', 'src/app/main.ts', 'src/explorer.ts', 'src/index.ts'],
    dirs: ['linked'],
  },
  [agent('claude'), agent('Explore'), agent('Plan')],
);
const listed = (query: string) => MENTION.filter(source, query, 0).map(MENTION.value);

describe('mentionAt', () => {
  it('finds the @ the caret is in, mid-sentence and on a later line', () => {
    expect(mentionAt('see @src/ap now', 11)).toEqual({ start: 4, query: 'src/ap' });
    expect(mentionAt('one\n@', 5)).toEqual({ start: 4, query: '' });
  });

  it('is no address, and is over at the space after it', () => {
    expect(mentionAt('ann@example.com', 15)).toBeNull();
    expect(mentionAt('see @src now', 12)).toBeNull();
  });

  it('goes on over spaces in an opened quote, until it closes', () => {
    expect(mentionAt('see @"docs/my no', 16)).toEqual({ start: 4, query: '"docs/my no' });
    expect(mentionAt('see @"docs/my notes.md"', 23)).toBeNull();
  });
});

describe('the @ list', () => {
  it('starts with what the folder holds itself, then the agents', () => {
    expect(listed('')).toEqual([
      ...['CLAUDE.md', 'docs/', 'linked/', 'src/'],
      ...['"claude (agent)"', '"Explore (agent)"', '"Plan (agent)"'],
    ]);
  });

  it('finds files and folders by the letters of their path, those so named first', () => {
    expect(listed('app')).toEqual(['src/app/', 'src/app/main.ts']);
    expect(listed('srcidx')).toEqual(['src/index.ts']);
  });

  it('puts a file or an agent of that name before a looser match', () => {
    expect(listed('claude')).toEqual(['CLAUDE.md', '"claude (agent)"']);
    expect(listed('expl')).toEqual(['src/explorer.ts', '"Explore (agent)"']);
  });

  it('writes a path with a space in quotes, over all of the name the caret is in', () => {
    const [value = ''] = listed('mynotes');
    expect(value).toBe('"docs/my notes.md"');
    const text = 'see @myno.md please';
    expect(MENTION.insert(text, mentionAt(text, 9)!, 9, value)).toEqual({
      text: 'see @"docs/my notes.md" please',
      caret: 24,
    });
    const quoted = 'see @"docs/my n" please';
    expect(MENTION.insert(quoted, mentionAt(quoted, 15)!, 15, value).text).toBe(
      'see @"docs/my notes.md" please',
    );
  });

  it('is quick over tens of thousands of files', () => {
    const files = Array.from({ length: 60_000 }, (_, i) => `packages/p${i % 300}/src/file${i}.ts`);
    const many = mentionable({ files, dirs: [] }, []);
    const start = performance.now();
    MENTION.filter(many, 'p12file4', 0);
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});
