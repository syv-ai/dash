// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { CodeBlock } from '../CodeBlock';
import { ClipboardWriteProvider } from '../CopyButton';

/* Code while the grammars that colour it are on their way. */

const block = (code: string) => (
  <ClipboardWriteProvider value={() => {}}>
    <CodeBlock code={code} lang="ts" />
  </ClipboardWriteProvider>
);
const shown = () => document.querySelector('code')!;

it('is there to read at once, and in colour from the start once they were loaded', async () => {
  render(block('const a = 1;'));
  expect(shown().innerHTML).toBe('const a = 1;');
  cleanup();
  // Awaited, or React never takes up again what waits in it.
  await act(async () => void render(block('const a = 1;')));
  await screen.findByText('const');
  expect(shown().textContent).toBe('const a = 1;');
  cleanup();
  render(block('let b = 2;'));
  expect(shown().querySelector('span')?.textContent).toBe('let');
});
