// @vitest-environment happy-dom
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettings } from '@renderer/state/settings';
import { commands, focus, paneCommands, TAB_CLOSE, TAB_NEXT } from '@renderer/state/keyboard';
import { bus, confirmQueue, type Teardown } from '@renderer/platform';
import { editorCommands } from '../commands';
import { followStoppedPages, forgetScripts } from '../editor/htmlScripts';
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
  unregister = commands.register([...paneCommands, ...editorCommands]);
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

  it('holds for a link’s file over a commit, unless the link has a line', async () => {
    await open('a.md');
    await toggle();
    await after(() => editorWorkspace.selectView('t1', COMMIT));
    const link = { preview: true, onDisk: true };
    await after(() => openTabAt(page.task, 'b.md', undefined, link));
    expect(source()).toHaveProperty('value', '# On disk');
    expect(rendered()).toBe(true);
    await after(() => openTabAt(page.task, 'c.md', LINE, link));
    expect(source()).toHaveProperty('value', '# On disk');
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

  it('closed and reopened, or split, is shown as it was', async () => {
    await open('a.md');
    await toggle();
    await after(() => openTabAt(page.task, 'b.md', LINE, {}));
    await after(() => commands.run('editor.split'));
    expect(screen.getAllByLabelText('Source')).toHaveLength(2);
    expect(rendered()).toBe(false);
    await after(() => tabs().close('t1', 1, 'b.md'));

    await after(() => tabs().close('t1', 0, 'b.md'));
    expect(rendered()).toBe(true);
    await after(() => tabs().reopen('t1'));
    expect(rendered()).toBe(false);
  });

  it('shows a commit’s change in its source after a pick in the working tree', async () => {
    await open('a.md');
    await toggle();
    await after(() => editorWorkspace.selectView('t1', COMMIT));
    expect(source()).toHaveProperty('value', '# In the commit');
    expect(rendered()).toBe(false);
  });

  it('closed with a pick, comes back without it in another view', async () => {
    await open('a.md');
    await toggle();
    await after(() => tabs().close('t1', 0, 'a.md'));
    await after(() => editorWorkspace.selectView('t1', COMMIT));
    await after(() => tabs().reopen('t1'));
    expect(rendered()).toBe(false);
  });

  it('keeps a pick between the staged and unstaged changes', async () => {
    await open('a.html');
    await toggle();
    await after(() => editorWorkspace.selectView('t1', { kind: 'working', ref: 'index' }));
    expect(rendered()).toBe(true);
  });

  it('opened again as a file takes the standing choice, made in the other group since', async () => {
    await open('a.md');
    await after(() => tabs().open('t1', 'b.md', { toSide: true }));
    await toggle();
    await after(() => tabs().focusGroup('t1', 0));
    expect(previews()).toHaveLength(1);
    await open('a.md');
    expect(previews()).toHaveLength(2);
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
    await open('b.ts');
    act(() => source().focus());
    await after(() => commands.run(TAB_NEXT, 'editor:0'));
    expect(document.activeElement).toBe(previews()[0]);
  });

  it('is in the code file as soon as a tab step from a rendered one lands, for a close chord right after', async () => {
    await show('a.md', true);
    await after(() => tabs().pin('t1', 0, 'a.md'));
    await open('b.ts');
    await activate('a.md');
    previews()[0]!.focus();
    act(() => void commands.run(TAB_NEXT, 'editor:0'));
    expect(document.activeElement).toBe(source());
    await after(() => commands.run(TAB_CLOSE, focus.pane()?.id ?? null));
    expect(tabs().layouts.t1?.groups[0]?.tabs).toEqual(['a.md']);
  });

  it('stays where it is when a code file is shown unasked over a preview that does not have it', async () => {
    await show('a.md', true);
    await after(() => tabs().pin('t1', 0, 'a.md'));
    (document.activeElement as HTMLElement | null)?.blur();
    await show('b.ts', false);
    expect(rendered()).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });
});

describe('an HTML file with scripts', () => {
  const asked = () => confirmQueue.pending()?.title ?? null;
  const bar = () => screen.queryByText('Scripts are off in this file.');
  afterEach(() => {
    confirmQueue.pending()?.close();
    forgetScripts();
    useSettings.getState().setRunHtmlScripts(false);
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    // happy-dom lays nothing out, and a preview without a size makes no frame.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
  });
  const frame = () => document.querySelector('iframe')!;
  const always = () => after(() => useSettings.getState().setRunHtmlScripts(true));
  const yes = async () => {
    await after(() => confirmQueue.pending()!.settle({ confirmed: true, checked: false }));
    await after(() => confirmQueue.pending()!.close());
  };

  it('asks as the person shows it rendered, once, and has a bar that asks again', async () => {
    await open('scripted.html');
    expect(asked()).toBeNull();
    await toggle();
    expect(asked()).toContain('scripted.html');
    expect(bar()).not.toBeNull();

    await after(() => confirmQueue.pending()!.settle({ confirmed: false, checked: false }));
    await after(() => confirmQueue.pending()!.close());
    await toggle();
    await toggle();
    expect(asked()).toBeNull();
    await after(() => void fireEvent.click(screen.getByRole('button', { name: 'Run scripts…' })));
    expect(asked()).toContain('scripted.html');
  });

  it('only has the bar when dashctl show opened it', async () => {
    await show('scripted.html', true);
    expect(bar()).not.toBeNull();
    expect(asked()).toBeNull();
  });

  it('is told from one without, which shows as it always has', async () => {
    await open('a.html');
    await toggle();
    expect(rendered()).toBe(true);
    expect([asked(), bar()]).toEqual([null, null]);
  });

  it('once allowed runs in a frame of main’s, which may run scripts and nothing more', async () => {
    await open('scripted.html');
    await toggle();
    expect(frame().getAttribute('sandbox')).toBe('allow-popups');
    await yes();
    expect(bar()).toBeNull();
    expect(frame().getAttribute('src')).toBe('dash-page://1/');
    expect(frame().getAttribute('sandbox')).toBe('allow-scripts');
    expect(page.served).toHaveLength(1);
  });

  it('is not a Markdown file with a script, whatever the setting', async () => {
    await always();
    await open('scripted.md');
    await toggle();
    expect(rendered()).toBe(true);
    expect([asked(), bar()]).toEqual([null, null]);
    expect(frame().getAttribute('srcdoc')).toContain('go(');
    expect(frame().getAttribute('sandbox')).toBe('allow-popups');
    expect(page.served).toEqual([]);
  });

  it('never runs, or asks for, the text of the file before it while its own loads', async () => {
    await open('scripted.html');
    await toggle();
    await yes();
    await show('scripted2.html', true);
    page.served.length = 0;
    // The step lands on the allowed file while the pane still holds the other one's text.
    act(() => tabs().activate('t1', 0, 'scripted.html'));
    await settle();
    expect(page.served.length).toBeGreaterThan(0);
    for (const { html } of page.served) expect(html).toContain("go('scripted.html')");
  });

  it('is not asked about on the text of the file before it', async () => {
    await open('scripted.html');
    act(() => tabs().open('t1', 'a.html'));
    fireEvent.click(screen.getByRole('button', { name: 'Show rendered preview' }));
    expect(asked()).toBeNull();
    await settle();
    expect([asked(), bar()]).toEqual([null, null]);
  });

  it('allowed as the working file is asked about again as a commit has it', async () => {
    await open('scripted.html');
    await toggle();
    await yes();
    page.served.length = 0;
    await after(() => editorWorkspace.selectView('t1', COMMIT));
    await toggle();
    expect(asked()).toContain('scripted.html');
    expect(bar()).not.toBeNull();
    expect(page.served).toEqual([]);
  });

  it('allowed in one commit never runs another’s text, still held while its own loads', async () => {
    const other: EditorView = { kind: 'commit', hash: 'def' };
    await after(() => editorWorkspace.selectView('t1', other));
    await open('scripted.html');
    await toggle();
    await yes();
    await after(() => editorWorkspace.selectView('t1', COMMIT));
    page.served.length = 0;
    // Shown rendered at once, before its own text is there.
    act(() => editorWorkspace.selectView('t1', other));
    fireEvent.click(screen.getByRole('button', { name: 'Show rendered preview' }));
    await settle();
    expect(page.served.length).toBeGreaterThan(0);
    for (const { html } of page.served) expect(html).toContain("go('def')");
  });

  it('stopped by main says so in the bar, whose button runs it again', async () => {
    const unfollow = followStoppedPages();
    await always();
    await open('scripted.html');
    await toggle();
    expect(frame().getAttribute('src')).toBe('dash-page://1/');

    const versions = page.served.map(({ version }) => version);
    await after(() => bus.emit('editor:pagesStopped', { versions }));
    expect(screen.queryByText(/^Scripts were stopped/)).not.toBeNull();
    expect(frame().getAttribute('src')).toBeNull();
    await after(() => void fireEvent.click(screen.getByRole('button', { name: 'Run scripts' })));
    expect(asked()).toBeNull();
    expect(frame().getAttribute('src')).toBe('dash-page://2/');
    unfollow();
  });
});
