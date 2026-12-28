import type { Token } from 'marked';
import { expect, it } from 'vitest';
import { typedTokens } from '../typedMarkdown';

/** The tokens as `type(what is in it)`, text as it is. */
const shape = (tokens: Token[]): string =>
  tokens
    .map((t) => {
      if (t.type === 'space') return '';
      if (t.type === 'br') return '\n';
      const inner = 'items' in t ? t.items : 'tokens' in t ? t.tokens : undefined;
      const words = 'text' in t ? t.text : '';
      if (t.type === 'text' && !inner) return words;
      if (t.type === 'text' || t.type === 'paragraph') return shape(inner ?? []);
      return `${t.type}(${inner ? shape(inner) : words})`;
    })
    .join('');
const read = (text: string) => shape(typedTokens(text));

it.each([
  ['**a** and *b* and `c`', 'strong(a) and em(b) and codespan(c)'],
  ['## Title\ntext', 'heading(Title)text'],
  ['so:\n> said\n> more', 'so:blockquote(said\nmore)'],
  ['do:\n1. one\n2. two', 'do:list(list_item(one)list_item(two))'],
  ['* a\n* *b*', 'list(list_item(a)list_item(em(b)))'],
  ['- a\n  - b', 'list(list_item(alist(list_item(b))))'],
  ['```ts\nx\n```', 'code(x)'],
])('reads %j as Markdown', (text, tokens) => expect(read(text)).toBe(tokens));

it.each([
  'why does <Dialog open> close?\n<div>\n  <b>x</b>\n</div>',
  'the __init__ of my_long_name and _this_',
  'src/*.ts and lib/*.ts, 2*3*4, f(*args, **kwargs)',
  'above\n---\nbelow\n***',
  'Error: no\n    at f (a.ts:1)\n\tat g',
  '+ added\n+ more',
  '#633 and\n>= 5',
  '| a | b |\n| - | - |\n| 1 | 2 |',
  '[a]: b\n[c](d) ~~e~~ &amp; \\* C:\\_x',
  'a ` b\nc ` d',
])('leaves %j as it was written', (text) => expect(read(text)).toBe(text));
