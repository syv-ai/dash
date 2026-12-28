import { expect, it } from 'vitest';
import { PLACEHOLDER, PLACEHOLDER_START, UNSPACED_IMAGE, UNSPACED_PASTE } from '../placeholders';

const unspaced = (text: string) => text.replace(/\s+/g, '');

it.each([
  ['[Pasted text #1]', undefined],
  ['[Pasted text #2 +1 line]', '1'],
  ['[Pasted text #13 +30 lines]', '30'],
])('%s is one paste, with its spaces and without', (placeholder, breaks) => {
  expect(`a ${placeholder} b`.split(PLACEHOLDER)).toEqual(['a ', placeholder, ' b']);
  expect(PLACEHOLDER_START.test(`a ${placeholder}`)).toBe(true);
  const read = UNSPACED_PASTE.exec(unspaced(`${placeholder} b`));
  expect([read?.[0], read?.[1]]).toEqual([unspaced(placeholder), breaks]);
});

it('[Image #1] is one picture, with its spaces and without', () => {
  const text = 'a [Image #1] b [Image #12]';
  expect(text.split(PLACEHOLDER)).toEqual(['a ', '[Image #1]', ' b ', '[Image #12]', '']);
  expect(PLACEHOLDER_START.test(text)).toBe(true);
  expect(unspaced(text).replace(UNSPACED_IMAGE, '')).toBe('ab');
  expect(UNSPACED_PASTE.test(unspaced('[Image #1]'))).toBe(false);
});

it('knows a placeholder whose end the box wrapped', () => {
  expect(PLACEHOLDER_START.test('[Pasted text #1 +30\nlines]')).toBe(true);
});
