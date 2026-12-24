// @vitest-environment happy-dom
import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { editorWorkspace } from '../workspace';
import { useEditorTabs } from '../editorTabsStore';
import { openTabAt } from '../openFileAt';
import type { EditorView } from '../types';
import { openEditorPage, settle } from './helpers/EditorPage';

vi.mock('../monaco-workers', async () => ({
  monaco: (await import('./helpers/pageMonaco')).pageMonaco(),
}));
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
