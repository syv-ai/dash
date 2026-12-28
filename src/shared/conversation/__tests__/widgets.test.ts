import { describe, expect, it } from 'vitest';
import { cutReply, replyParts } from '../widgets';

const widget = (html: string) => `\`\`\`widget\n${html}\n\`\`\`\n`;
const kinds = (reply: string) => replyParts(reply).map(({ kind }) => kind);

describe('replyParts', () => {
  it('parts a widget from the words around it, and loses nothing', () => {
    const reply = `Try it:\n\n${widget('<b>1</b>')}\nAnd **on**.`;
    const parts = replyParts(reply);
    expect(parts).toMatchObject([
      { kind: 'text' },
      { kind: 'widget', html: '<b>1</b>\n', isWhole: true },
      { kind: 'text' },
    ]);
    expect(parts.map(({ raw }) => raw).join('')).toBe(reply);
  });

  it('is not whole while it is written', () => {
    expect(replyParts('```widget\n<b>1')).toMatchObject([
      { kind: 'widget', html: '<b>1', isWhole: false },
    ]);
  });

  it('is whole when the reply ends at its fence', () => {
    expect(replyParts('```widget\n<b>1</b>\n```')).toMatchObject([{ isWhole: true }]);
  });

  it.each([
    ['another language', '```html\n<b>widget</b>\n```'],
    ['a language that only begins so', '```widgets\nx\n```'],
    ['one shown inside a longer fence', '````markdown\n```widget\n<b>1</b>\n```\n````'],
    ['the word in a sentence', 'A widget, or `widget`.'],
  ])('leaves %s as text', (_, reply) => expect(kinds(reply)).toEqual(['text']));

  it('keeps a shorter fence inside a widget', () => {
    expect(replyParts('````widget\na\n```\nb\n````')).toMatchObject([{ html: 'a\n```\nb\n' }]);
  });
});

describe('cutReply', () => {
  it('cuts the words and keeps the widgets', () => {
    const page = widget('x'.repeat(30_000));
    const { text, cut } = cutReply(`${'a'.repeat(15_000)}\n${page}${'b'.repeat(15_000)}`);
    expect(text).toContain(page);
    expect(text.length - page.length).toBe(20_000);
    expect(cut).toBe(10_001);
  });

  it('cuts a widget too long to run', () => {
    expect(cutReply(widget('x'.repeat(200_000))).text).toHaveLength(20_000);
  });
});
