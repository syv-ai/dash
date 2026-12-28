// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ConversationRow } from '@shared/conversation/transcript';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';

/* A path is a link where its file is, opened by the terminal's own route. */

const h = vi.hoisted(() => ({
  files: new Set<string>(),
  request: vi.fn(),
  open: vi.fn(() => Promise.resolve()),
}));
vi.mock('@renderer/platform', async (original) => ({
  ...(await original<object>()),
  request: h.request,
  ipc: () => ({ getHomeDir: () => '/Users/me' }),
}));

const { ConversationRowView } = await import('../ConversationRowView');
const { FolderContext } = await import('../FileLink');
const { locatedFiles, lookAgainForFiles } = await import('../filePlaces');
const { setFileLinkOpener } = await import('@renderer/features/terminal');

const whole = (text: string) => ({ text, cut: 0 });
const view = (row: ConversationRow, isGrowing = false) => (
  <ClipboardWriteProvider value={() => {}}>
    <FolderContext value="/repo">
      <ConversationRowView
        row={row}
        taskId="t1"
        cwd="/repo"
        isLive={false}
        isAwake
        isGrowing={isGrowing}
      />
    </FolderContext>
  </ClipboardWriteProvider>
);
const show = async (row: ConversationRow, isGrowing?: boolean) => {
  const shown = render(view(row, isGrowing));
  await act(async () => {});
  return shown;
};
const says = (text: string, id = '1:0'): ConversationRow => ({
  ...{ id, at: 0, kind: 'claude', text: whole(text) },
});
const links = () => screen.queryAllByRole('link').map((link) => link.textContent);

beforeEach(() => {
  h.files = new Set(['src/a.ts', 'Makefile.in', '/repo/src/a.ts', '/repo/b.ts']);
  h.open.mockClear();
  h.request.mockImplementation(async (channel: string, { filePath }: { filePath: string }) => {
    if (channel === 'conversation:names') return { commands: [{ name: 'ship-it' }], agents: [] };
    return h.files.has(filePath) ? { found: 'file', path: filePath } : { found: 'nothing' };
  });
  setFileLinkOpener(h.open);
  locatedFiles.clear();
});

it('links the files named in prose, inline code and links, and opens each at its line', async () => {
  await show(
    says(
      'See src/a.ts:3:4, `Makefile.in:12-20`, `cat src/a.ts` and [it](src/a.ts#L7). Not src/no.ts.',
    ),
  );
  expect(links()).toEqual(['src/a.ts:3:4', 'Makefile.in:12-20', 'src/a.ts', 'it']);
  for (const link of screen.getAllByRole('link')) fireEvent.click(link);
  expect(h.open.mock.calls).toEqual([
    [{ cwd: '/repo' }, 'src/a.ts', 3, 4],
    [{ cwd: '/repo' }, 'Makefile.in', 12, undefined],
    [{ cwd: '/repo' }, 'src/a.ts', undefined, undefined],
    [{ cwd: '/repo' }, 'src/a.ts', 7, undefined],
  ]);
});

it('links a file once a call has written it', async () => {
  await show(says('I wrote src/new.ts for you.'));
  expect(links()).toEqual([]);
  h.files.add('src/new.ts');
  await act(async () => lookAgainForFiles());
  expect(links()).toEqual(['src/new.ts']);
});

it('waits for the end of a path that is still being written', async () => {
  const { rerender } = await show(says('src/a.ts', 'live:1'), true);
  expect(links()).toEqual([]);
  rerender(view(says('src/a.ts and', 'live:2'), true));
  await act(async () => {});
  expect(links()).toEqual(['src/a.ts']);
});

it("opens a call's file without unfolding the call, and each file its patches changed", async () => {
  const patch = { file: null, lines: [' a', '+b'], add: 1, del: 0, at: 8 };
  const call = (over: object): ConversationRow => ({
    ...{ id: '1:0', at: null, kind: 'tool', callId: 'a', name: 'Edit', isOver: true, task: null },
    input: { title: '/repo/src/a.ts', command: null, text: whole('') },
    result: {
      ...{ kind: 'result', callId: 'a', outcome: 'done', output: whole(''), taskId: null },
      patches: [patch],
    },
    ...over,
  });
  const { unmount } = await show(call({}));
  const row = screen.getByRole('button', { name: 'Edit src/a.ts +1 Completed' });
  fireEvent.click(screen.getByRole('link', { name: 'src/a.ts' }));
  expect(h.open).toHaveBeenCalledWith({ cwd: '/repo' }, '/repo/src/a.ts', 8, undefined);
  expect(row.getAttribute('aria-expanded')).toBe('false');
  unmount();

  const bash = call({
    name: 'Bash',
    input: { title: '/repo/b.ts', command: whole('/repo/b.ts'), text: whole('') },
    result: {
      ...{ kind: 'result', callId: 'a', outcome: 'done', output: whole(''), taskId: null },
      patches: [{ ...patch, file: '/repo/b.ts', add: 600, del: 2 }],
    },
  });
  await show(bash);
  // The command a shell call runs is no file to open.
  expect(links()).toEqual([]);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Bash/ })));
  expect(screen.getByRole('link').parentElement?.parentElement?.textContent).toBe('b.ts+600−2');
});

it('shows the commands and files a message names, each file a link', async () => {
  const text = '/ship-it @src/a.ts#L9, not @src/no.ts';
  const { container } = await show({ id: '1:0', at: 0, kind: 'you', text: whole(text), images: 0 });
  await act(async () => {});
  const named = [...container.querySelectorAll('.text-named')].map((el) => el.textContent);
  expect(named).toEqual(['/ship-it', '@src/a.ts#L9']);
  expect(container.querySelector('p')!.textContent).toBe(text);
  fireEvent.click(screen.getByRole('link', { name: '@src/a.ts#L9' }));
  expect(h.open).toHaveBeenCalledWith({ cwd: '/repo' }, 'src/a.ts', 9, undefined);
});
