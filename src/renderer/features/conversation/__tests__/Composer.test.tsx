// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('@renderer/platform', async (actual) => ({
  ...(await actual<typeof import('@renderer/platform')>()),
  request,
  track: vi.fn(),
}));

const { Composer } = await import('../Composer');
const { draftOf, setDraft } = await import('../dockStore');

const box = () => screen.getByRole<HTMLTextAreaElement>('textbox');
/** The box's text becomes `text`, as the browser says of an edit of this kind. */
const edit = (inputType: string, text: string, caret = text.length) => {
  const el = box();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
  el.setSelectionRange(caret, caret);
  fireEvent(el, new InputEvent('input', { bubbles: true, inputType }));
};
const type = (text: string) => edit('insertText', text);
const press = (key: string) => fireEvent.keyDown(box(), { key });
const options = () => screen.queryAllByRole('option').map((o) => o.textContent);
const sent = () => request.mock.calls.filter(([channel]) => channel === 'conversation:send');

beforeEach(() => {
  request
    .mockReset()
    .mockImplementation(async (channel: string, { filePath } = { filePath: '' }) => {
      if (channel === 'conversation:names') {
        const model = { name: 'model', description: 'Switch model', source: 'builtin' };
        return { commands: [model], agents: [] };
      }
      if (channel === 'editor:locateFile') {
        return { found: filePath === 'src/app.ts' ? 'file' : 'nothing' };
      }
      if (channel === 'editor:listRepoFiles')
        return { files: ['src/app.ts', 'lib/one.ts'], dirs: [] };
      return undefined;
    });
  setDraft('t', '');
  render(<Composer taskId="t" cwd="/w" busy={false} mode={null} />);
});

it('runs the highlighted command with one Enter, and only fills it in with Tab', async () => {
  type('/mo');
  await waitFor(() => expect(options()).toEqual(['/modelSwitch model']));
  press('Tab');
  expect(draftOf('t')).toBe('/model ');
  expect(sent()).toEqual([]);
  type('/mo');
  press('Enter');
  expect(sent()).toEqual([['conversation:send', { taskId: 't', text: '/model ', pasted: [] }]]);
  expect(draftOf('t')).toBe('');
});

it.each(['/switch', 'please /mo', 'look at @ap'])(
  'sends %s as it was typed, though a list is open',
  async (text) => {
    type(text);
    await waitFor(() => expect(options()).toHaveLength(1));
    press('Enter');
    expect(sent().map(([, message]) => message.text)).toEqual([text]);
  },
);

it('fills in a row an arrow chose with Enter, and the first with Tab', async () => {
  type('look at @ap');
  await waitFor(() => expect(options()).toHaveLength(1));
  press('ArrowDown');
  press('Enter');
  expect(draftOf('t')).toBe('look at @src/app.ts ');
  type('look at @ap');
  press('Tab');
  expect(draftOf('t')).toBe('look at @src/app.ts ');
  expect(sent()).toEqual([]);
});

it('goes on into a folder that Tab filled in', async () => {
  type('look at @lib');
  await waitFor(() => expect(options()).toHaveLength(2));
  press('Tab');
  expect(draftOf('t')).toBe('look at @lib/');
  await waitFor(() => expect(options()).toContain('one.tslib/'));
});

it('sends a command typed out in full, or one nothing matches, with one Enter', async () => {
  type('/model');
  await waitFor(() => expect(options()).toHaveLength(1));
  press('Enter');
  type('/nosuch');
  press('Enter');
  expect(sent().map(([, { text }]) => text)).toEqual(['/model', '/nosuch']);
});

it('lists files mid-sentence, and Escape leaves the text', async () => {
  type('look at @ap');
  await waitFor(() => expect(options()).toHaveLength(1));
  press('Escape');
  expect(options()).toEqual([]);
  expect(draftOf('t')).toBe('look at @ap');
});

it('opens nothing for a text put in the box from outside', async () => {
  type('@ap');
  await waitFor(() => expect(options()).toHaveLength(1));
  setDraft('t', '@ap\n\n> quoted @app\n\n');
  await waitFor(() => expect(options()).toEqual([]));
});

it('tells what was pasted from what was typed, a paste over a selection too', () => {
  type('look at hello world');
  box().setSelectionRange(8, 19);
  fireEvent.paste(box());
  edit('insertFromPaste', 'look at hello there');
  type('look at hello there!');
  press('Enter');
  expect(sent()).toEqual([
    [
      'conversation:send',
      { taskId: 't', text: 'look at hello there!', pasted: [{ start: 8, end: 19 }] },
    ],
  ]);
});

it('takes what an undo brings back for pasted', () => {
  type('a ');
  edit('insertFromPaste', 'a log');
  edit('deleteContentBackward', 'a ');
  edit('historyUndo', 'a log');
  press('Enter');
  expect(sent()[0]![1]).toMatchObject({ pasted: [{ start: 2, end: 5 }] });
});

it("gives a command the session has and a file that exists their ink, over the field's text", async () => {
  const inked = () => [...document.querySelectorAll('.text-named')].map((el) => el.textContent);
  type('/mode @src/app.ts @src/no.ts');
  await waitFor(() => expect(inked()).toEqual(['@src/app.ts']));
  type('/model @src/app.ts @src/no.ts');
  await waitFor(() => expect(inked()).toEqual(['/model', '@src/app.ts']));
  expect(box().nextElementSibling?.textContent).toBe(box().value);
  // An input method draws its own marks in the field.
  fireEvent.compositionStart(box());
  expect(inked()).toEqual([]);
  fireEvent.compositionEnd(box());
  expect(inked()).toEqual(['/model', '@src/app.ts']);
});
