// @vitest-environment happy-dom
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, paneCommands, TAB_NEXT } from '@renderer/state/keyboard';
import type { Teardown } from '@renderer/platform';
import { useEditorTabs } from '../editorTabsStore';
import { openTabAt } from '../openFileAt';
import type { GroupIndex } from '../tabs/editorLayout';
import type { EditorView } from '../types';
import { connectWorkspaceHost, editorWorkspace, type WorkspaceHost } from '../workspace';
import { openEditorPage, settle } from './helpers/EditorPage';

vi.mock('../monaco-workers', async () => ({
  monaco: (await import('./helpers/pageMonaco')).pageMonaco(),
}));
vi.mock('../lsp', () => ({ installLsp: () => {} }));
vi.mock('../linkOpener', () => ({ installLinkOpener: () => {} }));

const COMMIT: EditorView = { kind: 'commit', hash: 'abc' };
/** The same each time, as a store's are: a new one each read renders for ever. */
const NO_COMMENTS = {};
const NO_COUNTS = new Map<string, number>();
const LINE = { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 1 };

let page: Awaited<ReturnType<typeof openEditorPage>>;
let unregister: Teardown;
beforeEach(async () => {
  unregister = commands.register(paneCommands);
  page = await openEditorPage();
});
afterEach(() => {
  page.stop();
  unregister();
  localStorage.clear();
});

const tabs = () => useEditorTabs.getState();
const after = async (change: () => void) => {
  act(change);
  await settle();
};
const open = (path: string) => after(() => tabs().open('t1', path));
const activate = (path: string, group: GroupIndex = 0) =>
  after(() => tabs().activate('t1', group, path));
const show = (path: string, rendered: boolean) =>
  after(() => tabs().show('t1', path, { lines: null, rendered }));
const previews = () => screen.queryAllByRole('group', { name: 'Rendered preview' });
const rendered = () => previews().length > 0;
const source = () => screen.getByLabelText('Source');
/** Presses the toggle of the pane shown, the last group's when split. */
const toggle = () =>
  after(() => {
    fireEvent.click(
      screen.getAllByRole('button', { name: /^Show (source|rendered preview)$/ }).at(-1)!,
    );
  });

describe('the standing choice', () => {
  it('opens every Markdown file rendered once one is, until it is turned off', async () => {
    await open('a.md');
    expect(rendered()).toBe(false);
    await toggle();
    await open('b.md');
    expect(rendered()).toBe(true);
    await toggle();
    await open('c.md');
    expect(rendered()).toBe(false);
  });

  it('is not HTML’s, whose toggle is its own tab’s', async () => {
    await open('a.html');
    await toggle();
    await open('b.html');
    expect(rendered()).toBe(false);
    await open('c.md');
    expect(rendered()).toBe(false);
    await activate('a.html');
    expect(rendered()).toBe(true);
  });

  it('leaves a commit’s files in their source, and a toggle there leaves it', async () => {
    await open('a.md');
    await toggle();
    await after(() => editorWorkspace.selectView('t1', COMMIT));
    await open('b.md');
    expect(rendered()).toBe(false);
    await toggle();
    await toggle();
    await after(() => editorWorkspace.selectView('t1', { kind: 'working', ref: 'HEAD' }));
    await open('c.md');
    expect(rendered()).toBe(true);
  });

  it('leaves the file in the other group as it is', async () => {
    await open('a.md');
    await after(() => tabs().open('t1', 'b.md', { toSide: true }));
    await toggle();
    expect(previews()).toHaveLength(1);
  });
});

describe('a tab', () => {
  it('stays as the person put it when dashctl show opened it, over a switch away and back', async () => {
    await show('a.md', true);
    expect(rendered()).toBe(true);
    await toggle();
    await open('b.ts');
    await activate('a.md');
    expect(rendered()).toBe(false);
    await show('a.md', true);
    expect(rendered()).toBe(true);
  });

  it('stays rendered as shown, with another file shown since', async () => {
    await show('a.md', true);
    await after(() => tabs().pin('t1', 0, 'a.md'));
    await show('b.md', false);
    expect(rendered()).toBe(false);
    await activate('a.md');
    expect(rendered()).toBe(true);
  });

  it('opened at a line keeps its source, over a switch away and back, until opened as a file', async () => {
    await open('a.md');
    await toggle();
    await after(() => openTabAt(page.task, 'b.md', LINE, {}));
    expect(rendered()).toBe(false);
    await activate('a.md');
    expect(rendered()).toBe(true);
    await activate('b.md');
    expect(rendered()).toBe(false);
    await open('b.md');
    expect(rendered()).toBe(true);
  });

  it('opened on a comment keeps its source', async () => {
    const disconnect = connectWorkspaceHost({
      scopeOf: () => 'live',
      gitStatus: () => null,
      commentsByFile: () => NO_COMMENTS,
      countsByScope: () => NO_COUNTS,
      pruneComments: () => {},
      viewDropped: () => {},
      subscribe: () => () => {},
    } as unknown as WorkspaceHost);
    await open('a.md');
    await toggle();
    await after(() => editorWorkspace.revealComment('t1', 'a.md', 'c1', 'live'));
    expect(rendered()).toBe(false);
    await open('b.md');
    await activate('a.md');
    expect(rendered()).toBe(false);
    disconnect();
  });

  it('forgets how it was shown once closed', async () => {
    await show('a.md', true);
    await after(() => tabs().close('t1', 0, 'a.md'));
    await after(() => tabs().reopen('t1'));
    expect(rendered()).toBe(false);
  });

  it('beside the same file in the other group shows its own way, also when the first group goes', async () => {
    await open('a.md');
    await after(() => tabs().open('t1', 'a.md', { toSide: true }));
    await toggle();
    expect(previews()).toHaveLength(1);
    await after(() => tabs().close('t1', 0, 'a.md'));
    expect(previews()).toHaveLength(1);
  });
});

describe('the keyboard', () => {
  it('goes to the preview on a row’s Enter, never to the source under it', async () => {
    await open('a.md');
    await toggle();
    await after(() => openTabAt(page.task, 'b.md', undefined, { focus: true }));
    expect(document.activeElement).toBe(previews()[0]);
    expect(source().closest('[inert]')).not.toBeNull();

    await toggle();
    await after(() => openTabAt(page.task, 'b.md', undefined, { focus: true }));
    expect(document.activeElement).toBe(source());
    expect(source().closest('[inert]')).toBeNull();
  });

  it('leaves the source for the preview when a tab step lands on a rendered file', async () => {
    await show('a.md', true);
    await after(() => tabs().pin('t1', 0, 'a.md'));
    await after(() => openTabAt(page.task, 'b.ts', undefined, { focus: true }));
    expect(document.activeElement).toBe(source());
    await after(() => commands.run(TAB_NEXT, 'editor:0'));
    expect(document.activeElement).toBe(previews()[0]);
  });
});
