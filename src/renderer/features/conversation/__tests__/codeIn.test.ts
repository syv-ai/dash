import { expect, it } from 'vitest';
import { codeIn } from '../codeIn';

const code = (text: string) =>
  codeIn(text).map(({ start, end, inline }) => inline ?? { block: text.slice(start, end) });

it('finds fenced blocks and inline code, in order', () => {
  const block = '```python\ndef f():\n    return `x`\n```';
  expect(code(`Run \`a b\` on\n${block}\nthen \`\` c\`d \`\`.`)).toEqual(['a b', { block }, 'c`d']);
});

it('ends a block only at a fence of its own kind, as long or longer', () => {
  const block = '````\n```\n~~~~\n`````';
  expect(code(`${block}\nafter`)).toEqual([{ block }]);
  expect(code('~~~\nleft open\n```')).toEqual([{ block: '~~~\nleft open\n```' }]);
});

it('takes no lone backtick, no pair over two lines and no fence inside a line for a mark', () => {
  expect(code('a ` b\nc ` d, and ``` e')).toEqual([]);
  expect(code('```one line```')).toEqual(['one line']);
});
