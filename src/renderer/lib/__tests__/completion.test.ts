import { describe, expect, it } from 'vitest';
import { rankMatches, replaceToken } from '../completion';

describe('rankMatches', () => {
  const names = ['tools:deploy', 'deploy', 'review', 'Redeploy', 'cy'];
  const self = (name: string) => name;

  it.each([
    [
      'prefix matches first, then the rest containing it, any case',
      'DEP',
      8,
      ['deploy', 'tools:deploy', 'Redeploy'],
    ],
    ['everything for an empty query', '', 8, names],
    ['at most the limit', '', 2, ['tools:deploy', 'deploy']],
    ['nothing when nothing matches', 'zz', 8, []],
  ])('lists %s', (_, query, limit, expected) => {
    expect(rankMatches(names, self, query, limit)).toEqual(expected);
  });

  it('ranks by the name it is given', () => {
    const items = [{ name: 'xab' }, { name: 'abx' }];
    expect(rankMatches(items, (i) => i.name, 'ab')).toEqual([{ name: 'abx' }, { name: 'xab' }]);
  });
});

describe('replaceToken', () => {
  // A `.` only inside an @name; anything of a /name.
  const REST: Record<string, RegExp> = { '@': /(?:[\w-]|\.(?=[\w-]))*/u, '/': /[\w.:-]*/u };

  /** Picks `name` in `typed`, whose `|` is the caret, for the token at the last
   *  `sigil` before it; the result marks the new caret the same way. */
  const pick = (sigil: string, typed: string, name: string) => {
    const caret = typed.indexOf('|');
    const text = typed.replace('|', '');
    const start = text.lastIndexOf(sigil, caret - 1);
    const out = replaceToken(text, { start, caret }, { sigil, name, rest: REST[sigil]! });
    return `${out.text.slice(0, out.caret)}|${out.text.slice(out.caret)}`;
  };

  it.each([
    ['@', 'caret at the end', 'hi @an|', 'annie', 'hi @annie |'],
    ['@', 'text after kept, its space not doubled', '@a| see this', 'ann', '@ann |see this'],
    ['@', 'caret inside a name: its rest goes', '@nic|olai', 'nicolai', '@nicolai |'],
    ['@', 'an address after the name stays', '@an|n@example.com', 'ann', '@ann |@example.com'],
    ['@', 'a full stop after the name stays', 'hi @nic|.', 'nicolai', 'hi @nicolai |.'],
    ['@', 'a dot inside the name goes with it', '@j|o.ann x', 'jo.ann', '@jo.ann |x'],
    ['/', 'caret at the end', '/rev|', 'review', '/review |'],
    ['/', 'caret inside a name: its rest goes', '/re|v-old 12', 'review', '/review |12'],
    ['/', 'a plugin name’s colon is part of it', '/to|:dep x', 'tools:deploy', '/tools:deploy |x'],
  ])('%s, %s', (sigil, _, typed, name, expected) => {
    expect(pick(sigil, typed, name)).toBe(expected);
  });
});
