// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
const toasted = vi.hoisted(() => vi.fn());
const paths = vi.hoisted(() => new Map<File, string>());
vi.mock('@renderer/platform', async (actual) => ({
  ...(await actual<typeof import('@renderer/platform')>()),
  request,
  ipc: () => ({ getPathForFile: (file: File) => paths.get(file) ?? '' }),
  toast: { error: toasted, failure: toasted },
  track: vi.fn(),
}));

const { Composer } = await import('../Composer');
const { draftOf, setDraft, useDrafts } = await import('../draftStore');

/** What a paste brings, as the browser has it. */
const clipboard = ({ text = '', files = [] }: { text?: string; files?: File[] }) => ({
  getData: (type: string) => (type === 'text/plain' ? text : ''),
  files,
});
const composer = (queued = false) => (
  <Composer taskId="t" cwd="/w" busy={queued} queued={queued} mode={null} />
);
let view: ReturnType<typeof render>;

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
  toasted.mockReset();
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
      if (channel === 'conversation:history') {
        return ['/model', 'top\nend'].map((text) => ({ text, pasted: [] }));
      }
      return undefined;
    });
  useDrafts.setState({}, true);
  view = render(composer());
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
  fireEvent.paste(box(), { clipboardData: clipboard({ text: 'hello there' }) });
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

it('goes back through what was sent from its first line, and forward from its last', async () => {
  const at = () => box().selectionStart;
  type('mine');
  press('ArrowUp');
  await waitFor(() => expect(box().value).toBe('/model'));
  screen.getByText('History 2 of 2');
  // The recalled command opens no list, which would take the next arrow.
  fireEvent.select(box());
  press('ArrowUp');
  await waitFor(() => expect(box().value).toBe('top\nend'));
  expect(at()).toBe(7);
  // On its last line there is a row above: the caret's to go to.
  expect(fireEvent.keyDown(box(), { key: 'ArrowUp' })).toBe(true);
  press('ArrowDown');
  await waitFor(() => expect(box().value).toBe('/model'));
  expect(at()).toBe(0);
  press('ArrowDown');
  await waitFor(() => expect(box().value).toBe('mine'));
  expect(screen.queryByText(/^History/)).toBeNull();
});

it('leaves an arrow with a selection, or a key held, to the field', () => {
  type('mine');
  expect(fireEvent.keyDown(box(), { key: 'ArrowUp', shiftKey: true })).toBe(true);
  box().setSelectionRange(0, 4);
  expect(fireEvent.keyDown(box(), { key: 'ArrowUp' })).toBe(true);
  expect(request).not.toHaveBeenCalledWith('conversation:history', expect.anything());
});

it('takes back what is queued rather than going through what was sent', () => {
  view.rerender(composer(true));
  press('ArrowUp');
  expect(request.mock.calls).toEqual([['conversation:takeBack', { taskId: 't' }]]);
});

describe('attached files', () => {
  const attach = async (...paths: string[]) => {
    request.mockResolvedValueOnce(paths);
    fireEvent.click(screen.getByRole('button', { name: 'Attach files' }));
    await waitFor(() => expect(names()).toContain(paths.at(-1)!.split(/[\\/]/).at(-1)));
  };
  const names = () => screen.queryAllByRole('listitem').map((chip) => chip.textContent);

  it('go with the message, named as Claude Code reads them, and are off the next one', async () => {
    await attach('/w/src/app.ts', '/tmp/my shot.png');
    expect(request).toHaveBeenLastCalledWith('app:pickFiles', { folder: '/w' });
    await attach('/w/src/app.ts');
    expect(names()).toEqual(['app.ts', 'my shot.png']);
    type('look at these');
    press('Enter');
    expect(sent()).toEqual([
      [
        'conversation:send',
        {
          taskId: 't',
          text: 'look at these\n@src/app.ts @"/tmp/my shot.png"',
          pasted: [],
        },
      ],
    ]);
    expect(names()).toEqual([]);
  });

  it('can be taken off, and go without a word', async () => {
    await attach('/w/a.txt', '/w/b.txt');
    fireEvent.click(screen.getByRole('button', { name: 'Remove a.txt' }));
    expect(names()).toEqual(['b.txt']);
    expect(document.activeElement).toBe(box());
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(sent()[0]![1]).toMatchObject({ text: '@b.txt' });
  });

  describe('that were pasted', () => {
    const picture = () => new File(['x'], 'image.png', { type: 'image/png' });
    /** True where the box was left to paste it itself. */
    const paste = (what: Parameters<typeof clipboard>[0]) =>
      fireEvent.paste(box(), { clipboardData: clipboard(what) });

    it('are the file main writes a picture to', async () => {
      request.mockResolvedValueOnce('/tmp/dash-pasted-x/pasted-101500.png');
      expect(paste({ files: [picture()] })).toBe(false);
      await waitFor(() => expect(names()).toEqual(['pasted-101500.png']));
      expect(request).toHaveBeenLastCalledWith('app:clipboardSaveImage');
      press('Enter');
      expect(sent()[0]![1]).toMatchObject({ text: '@/tmp/dash-pasted-x/pasted-101500.png' });
    });

    it('are said to be left out where the picture is not written', async () => {
      request.mockRejectedValueOnce(new Error('No room on the disk'));
      paste({ files: [picture()] });
      await waitFor(() => expect(toasted).toHaveBeenCalled());
      expect(names()).toEqual([]);
    });

    it('are named by their own path, on Windows too', () => {
      const file = new File(['x'], 'my shot.png', { type: 'image/png' });
      paths.set(file, 'C:\\Users\\Jo Doe\\my shot.png');
      expect(paste({ files: [file] })).toBe(false);
      expect(names()).toEqual(['my shot.png']);
      press('Enter');
      expect(sent()[0]![1]).toMatchObject({ text: '@"C:\\Users\\Jo Doe\\my shot.png"' });
    });

    it('are files where their names come with them as text, as from Finder', () => {
      const file = new File(['x'], 'plan.pdf', { type: 'application/pdf' });
      paths.set(file, '/Users/jo/plan.pdf');
      expect(paste({ text: 'plan.pdf', files: [file] })).toBe(false);
      expect(names()).toEqual(['plan.pdf']);
    });

    it('are none where there is text too, which goes in the box', () => {
      expect(paste({ text: 'a cell', files: [picture()] })).toBe(true);
      expect(request).not.toHaveBeenCalledWith('app:clipboardSaveImage');
    });
  });

  it('come back with a message that was refused', async () => {
    await attach('/w/a.txt');
    type('look');
    request.mockRejectedValueOnce(new Error('A prompt is open'));
    press('Enter');
    await waitFor(() => expect(names()).toEqual(['a.txt']));
    expect(draftOf('t')).toBe('look');
  });
});
