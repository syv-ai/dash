// @vitest-environment happy-dom
import { useRef, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

/* The `/` list of the New task dialog's prompt: which `/` opens it, and that Enter picks from it. */

const { slashCommands } = await import('../resources');
const { useSlashCommands } = await import('../useSlashCommands');

function Prompt() {
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const slash = useSlashCommands({ field, projectPath: '/p', text, setText });
  return (
    <>
      <textarea
        ref={field}
        value={text}
        onChange={slash.onChange}
        onKeyDown={(e) => void slash.onKeyDown(e)}
      />
      <output>{slash.open ? slash.items.map(({ name }) => name).join() : 'shut'}</output>
    </>
  );
}

it('opens in the leading run of commands alone, its first ready for Enter', () => {
  vi.stubGlobal('requestAnimationFrame', () => 0);
  slashCommands.set('/p', [{ name: 'fix', description: 'Mends it', source: 'project' }]);
  render(<Prompt />);
  const box = screen.getByRole<HTMLTextAreaElement>('textbox');
  const type = (value: string) => fireEvent.change(box, { target: { value } });
  const list = () => screen.getByRole('status').textContent;
  type('Please /fi');
  expect(list()).toBe('shut');
  type('/mends');
  expect(list()).toBe('shut');
  for (const [typed, picked] of [
    ['  /fi', '  /fix '],
    ['/write-tests /', '/write-tests /fix '],
  ] as const) {
    type(typed);
    expect(list()).toBe('fix');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box.value).toBe(picked);
  }
});
