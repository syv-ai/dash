// @vitest-environment happy-dom
import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bus } from '@renderer/platform';
import { editorWorkspace } from '../workspace';
import { useEditors } from '../editorsStore';
import { useEditorTabs } from '../editorTabsStore';
import { registerOpener } from '../lsp/opener';
import { monaco } from '../monaco-workers';
import { openTabAt } from '../openFileAt';
import { installShowRequests } from '../showFile';
import type { EditorView } from '../types';
import { openEditorPage, settle } from './helpers/EditorPage';

const registerEditorOpener = vi.hoisted(() => vi.fn());
vi.mock('../monaco-workers', async () => {
  const monaco = (await import('./helpers/pageMonaco')).pageMonaco();
  return { monaco: { ...monaco, editor: { ...monaco.editor, registerEditorOpener } } };
});
vi.mock('../lsp', () => ({ installLsp: () => {} }));
vi.mock('../linkOpener', () => ({ installLinkOpener: () => {} }));

const COMMIT: EditorView = { kind: 'commit', hash: 'abc' };
const PR: EditorView = { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' };

let page: Awaited<ReturnType<typeof openEditorPage>>;
beforeEach(async () => {
  page = await openEditorPage();
});
afterEach(() => {
  page.stop();
  localStorage.clear();
});

const source = () => screen.getByLabelText<HTMLTextAreaElement>('Source').value;
const after = async (act_: () => void) => {
  act(act_);
  await settle();
};
const pick = (view: EditorView) => after(() => editorWorkspace.selectView('t1', view));
const openLink = (path: string) =>
  after(() => openTabAt(page.task, path, undefined, { preview: true, onDisk: true }));
/** `dashctl show`, its editor opened as the task's sidebar does. */
const showFile = async (path: string) => {
  const stop = installShowRequests();
  await after(() => {
    bus.emit('app:showFile', { taskId: 't1', path, lines: null, source: false });
    useEditors.getState().open({ cwd: page.task.path, filePath: '' });
  });
  stop();
};
const openFromList = (path: string) => after(() => useEditorTabs.getState().open('t1', path));

it.each([
  ['a commit', COMMIT],
  ['a PR that is not checked out', PR],
])('shows a link’s file as it is on disk over %s, and leaves the view be', async (_name, view) => {
  await pick(view);
  await openFromList('a.ts');
  expect(source()).toBe('# In the commit');
  await openLink('b.ts');
  expect(source()).toBe('# On disk');
  expect(editorWorkspace.currentView('t1')).toEqual(view);

  await after(() => useEditorTabs.getState().activate('t1', 0, 'a.ts'));
  expect(source()).toBe('# In the commit');
  await after(() => useEditorTabs.getState().activate('t1', 0, 'b.ts'));
  expect(source()).toBe('# On disk');
});

it('shows a link’s file in the view once it is opened from the view’s list, or another view is picked', async () => {
  await pick(COMMIT);
  await openLink('b.ts');
  await openFromList('b.ts');
  expect(source()).toBe('# In the commit');

  await openLink('b.ts');
  expect(source()).toBe('# On disk');
  await after(() => useEditorTabs.getState().pin('t1', 0, 'b.ts'));
  await pick({ kind: 'commit', hash: 'def' });
  await openFromList('c.ts');
  await after(() => useEditorTabs.getState().activate('t1', 0, 'b.ts'));
  expect(source()).toBe('# In the commit');
});

it.each([
  ['a link', () => openLink('b.ts')],
  ['dashctl show', () => showFile('b.ts')],
])(
  'opens the file of %s, not the first the commit changed, with the editor closed as the commit was picked',
  async (_name, openIt) => {
    const api = window.electronAPI as unknown as Record<string, unknown>;
    api['editor:listFilesInCommit'] = () =>
      Promise.resolve({ success: true, data: [{ path: 'c.ts' }] });
    await after(() => useEditors.getState().close(page.task.path));
    await pick({ kind: 'commit', hash: 'fed' });
    await openIt();
    expect(useEditorTabs.getState().layouts.t1!.groups[0]).toMatchObject({
      tabs: ['b.ts'],
      active: 'b.ts',
    });
    expect(source()).toBe('# On disk');
  },
);

it('keeps a tab’s version with it when it is split, and when it is closed and reopened', async () => {
  await pick(COMMIT);
  await openFromList('a.ts');
  await openLink('b.ts');
  await after(() => useEditorTabs.getState().split('t1'));
  const shown = () => screen.getAllByLabelText<HTMLTextAreaElement>('Source').map((s) => s.value);
  expect(shown()).toEqual(['# On disk', '# On disk']);
  // Opened from the list in one group, it stays the link's in the other.
  await openFromList('b.ts');
  expect(shown()).toEqual(['# On disk', '# In the commit']);
  await after(() => useEditorTabs.getState().close('t1', 1, 'b.ts'));

  await after(() => useEditorTabs.getState().close('t1', 0, 'b.ts'));
  expect(source()).toBe('# In the commit');
  await after(() => useEditorTabs.getState().reopen('t1'));
  expect(source()).toBe('# On disk');
});

it('opens a definition in a file as it is on disk, over a commit too', async () => {
  registerOpener();
  const [opener] = registerEditorOpener.mock.calls[0]!;
  await pick(COMMIT);
  await openLink('b.ts');
  const target = monaco.Uri.file(`${page.task.path}/c.ts`);
  await after(() => {
    opener.openCodeEditor({ getModel: () => null }, target, { lineNumber: 3, column: 1 });
  });
  expect(useEditorTabs.getState().layouts.t1!.groups[0]!.active).toBe('c.ts');
  expect(source()).toBe('# On disk');
});
