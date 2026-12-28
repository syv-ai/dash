import { describe, expect, it } from 'vitest';
import { edited, joined, partsOf, typedMessage, type Message } from '../message';

/** The message with its pasted stretches in «». */
const shown = (message: Message) =>
  partsOf(message)
    .map(({ text, isPasted }) => (isPasted ? `«${text}»` : text))
    .join('');
const pasted = (before: string, text: string, after = ''): Message => ({
  text: before + text + after,
  pasted: [{ start: before.length, end: before.length + text.length }],
});

describe('an edit', () => {
  const draft = pasted('see ', 'one two three', ' ok');

  it.each([
    ['before it', 'so, see one two three ok', 'so, see «one two three» ok'],
    ['after it', 'see one two three, ok', 'see «one two three», ok'],
    ['within it', 'see one 2 two three ok', 'see «one 2 two three» ok'],
    ['taking some of it', 'see one three ok', 'see «one three» ok'],
    ['over its start', 'look! two three ok', '«look! two three» ok'],
    ['over its end', 'see one two!', 'see «one two!»'],
    ['taking all of it', 'see  ok', 'see  ok'],
    ['emptying the draft', '', ''],
  ])('%s leaves what is left of a paste marked', (_, text, after) => {
    expect(shown(edited(draft, text, 'typed'))).toBe(after);
  });

  it('keeps two pastes apart, and marks a new one', () => {
    const second = edited(draft, 'see one two three, four ok', 'pasted');
    expect(shown(second)).toBe('see «one two three»«, four» ok');
    expect(shown(edited(second, 'see one two, four ok', 'typed'))).toBe('see «one two»«, four» ok');
  });

  it('marks all of a paste that begins as what it replaced did', () => {
    const over = edited(typedMessage('hello world'), 'hello there', { start: 0, end: 11 });
    expect(shown(over)).toBe('«hello there»');
  });

  it('cuts no character in two', () => {
    const smile = edited(typedMessage('😀'), '😃', 'pasted');
    expect(shown(smile)).toBe('«😃»');
  });
});

it('joins messages with their marks', () => {
  expect(shown(joined([pasted('a ', 'log'), typedMessage('and'), pasted('', 'x')], '\n'))).toBe(
    'a «log»\nand\n«x»',
  );
});

it('reads stretches that are out of order, over each other or out of bounds as pasted', () => {
  const message = {
    text: 'abcdef',
    pasted: [
      { start: 4, end: 99 },
      { start: 1, end: 3 },
      { start: 2, end: 3 },
    ],
  };
  expect(shown(message)).toBe('a«bc»d«ef»');
});
