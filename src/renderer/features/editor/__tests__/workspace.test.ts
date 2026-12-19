import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileChange } from '@shared/git';
import type { PrReview } from '@shared/pr';
import type { Task } from '@shared/types';
import type { EditorView } from '../types';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';

/*
 * The editor's workspace store: the view a task's editor shows, and what
 * follows from it without anyone rendering (the tabs a picked view keeps, the
 * file it opens, the fallback from a commit that is gone, the files it holds,
 * the close it guards). Driven through the stores it follows, booted as the
 * app boots it; the reads it waits on are subscribed to as the sidebar would.
 */

const h = vi.hoisted(() => ({
  dirty: new Set<string>(),
  dirtyListeners: new Set<() => void>(),
  retain: vi.fn(),
  toastError: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock('../models', () => ({
  isDirty: (uri: string) => h.dirty.has(uri),
  workingUri: (p: string) => p,
  anyDirtyUnder: (dir: string) => [...h.dirty].some((p) => p.startsWith(dir)),
  retain: h.retain,
  releaseRetained: vi.fn(),
  subscribeDirty: (l: () => void) => {
    h.dirtyListeners.add(l);
    return () => h.dirtyListeners.delete(l);
  },
}));
vi.mock('@renderer/platform', async (actual) => ({
  ...(await actual<typeof import('@renderer/platform')>()),
  toast: { error: h.toastError },
  confirm: h.confirm,
}));

const { bus, runInit } = await import('@renderer/platform');
const { filesModule } = await import('@renderer/features/files');
const { useProjects } = await import('@renderer/state/projects');
const { useEditors } = await import('../editorsStore');
const { useEditorTabs, selectLayout } = await import('../editorTabsStore');
const { mayCloseEditor } = await import('../closeGuard');
const { commitFiles, repoListing } = await import('../data/viewResources');
const { connectWorkspaceHost, editorWorkspace, editorWorkspaceModule, useWorkspace } =
  await import('../workspace');

const WORKING = { kind: 'working', ref: 'HEAD' } as const;
const COMMIT = { kind: 'commit', hash: 'abc' } as const;
const PR_VIEW = { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' } as const;

const file = (path: string): FileChange => ({ path }) as FileChange;
const review = (over: Partial<PrReview> = {}): PrReview =>
  ({ provider: 'github', number: 7, base: 'b1', head: 'h1', threads: [], ...over }) as PrReview;

/** Each test has its own task and folder: the reads are cached per folder. */
let n = 0;
let key: string;
let cwd: string;
let stop: () => void;
let listings: Record<string, string[]>;
/** The reads that fail: a tree's listing by its name, a commit's files as `files:<sha>`. */
let failing: Set<string>;
let changes: Record<string, FileChange[]>;
const host = {
  reviewOf: vi.fn<() => PrReview | null>(() => null),
  loadReview: vi.fn(),
  scopeOf: (view: EditorView) =>
    view.kind === 'pr'
      ? `pr:${view.provider}:${view.number}`
      : view.kind === 'commit'
        ? `commit:${view.hash}`
        : 'live',
  pruneComments: vi.fn(),
  viewDropped: vi.fn(),
  /** The git status held, and the folder it was read from. */
  status: null as { cwd: string; files: FileChange[] } | null,
  gitStatus: (at: string) =>
    host.status?.cwd === at ? { files: host.status.files, headSha: null } : null,
  commentsByFile: () => ({}),
  countsByScope: () => new Map<string, number>(),
  unresolved: () => [],
  listeners: new Set<() => void>(),
  subscribe: (listener: () => void) => {
    host.listeners.add(listener);
    return () => void host.listeners.delete(listener);
  },
  /** Git read the status of the folder at `at`. */
  gitRead(at: string, files: FileChange[] = []) {
    host.status = { cwd: at, files };
    for (const listener of [...host.listeners]) listener();
  },
};

const task = (id: string, path: string): Task =>
  ({ id, projectId: 'p1', name: id, branch: 'b', path, archivedAt: null }) as Task;

const settle = () => new Promise((r) => setTimeout(r, 0));
const current = () => useWorkspace.getState().current;
const picked = () => current()?.picked;
const tabs = () => selectLayout(key)(useEditorTabs.getState()).groups[0]!;
const openEditor = (over: object = {}) =>
  useEditors.getState().open({ cwd, filePath: '', ...over });
/** As the sidebar does once the editor is open: read the view's tree and files. */
async function showFiles(hash: string | null = null, base?: string) {
  repoListing.subscribe({ cwd, hash }, () => {});
  if (hash) commitFiles.subscribe({ cwd, hash, base }, () => {});
  await settle();
}

function boot(active = true) {
  useProjects.setState({
    tasksByProject: { p1: [task(key, cwd), task('other', '/elsewhere')] },
    activeTaskId: active ? key : null,
  });
  stop = runInit((scope) => {
    filesModule.init(scope);
    editorWorkspaceModule.init(scope);
    scope.add(connectWorkspaceHost(host));
  });
}

beforeEach(() => {
  key = `t${++n}`;
  cwd = `/w${n}`;
  listings = { working: ['README.md', 'a.ts', 'b.ts'], abc: ['a.ts', 'c.ts'] };
  failing = new Set();
  changes = { abc: [file('c.ts'), file('a.ts')], h1: [file('a.ts')] };
  h.dirty.clear();
  host.reviewOf.mockReturnValue(null);
  host.status = { cwd, files: [] };
  host.loadReview.mockResolvedValue({ ok: false, error: 'offline' });
  installWindow(
    makeElectronApiMock({
      'editor:listRepoFiles': vi.fn(({ source }: { source: { kind: string; hash?: string } }) => {
        const tree = source.hash ?? 'working';
        return Promise.resolve(
          failing.has(tree)
            ? { success: false, error: 'git timed out' }
            : { success: true, data: { files: listings[tree] ?? [], dirs: [] } },
        );
      }),
      // As main answers: a gone commit changed nothing; any other unknown
      // hash, or one set to fail, is git failing.
      'editor:listFilesInCommit': vi.fn(({ hash }: { hash: string }) =>
        Promise.resolve(
          hash === 'gone'
            ? { success: true, data: [] }
            : failing.has(`files:${hash}`) || !changes[hash]
              ? { success: false, error: 'git timed out' }
              : { success: true, data: changes[hash] },
        ),
      ),
    }),
  );
});
afterEach(() => {
  stop();
  useEditors.getState().close(cwd);
  vi.clearAllMocks();
  resetWindow();
});

describe('a task’s workspace', () => {
  it('starts on the working tree when the task becomes the open one', () => {
    boot(false);
    expect(picked()).toBeUndefined();
    useProjects.setState({ activeTaskId: key });
    expect(picked()).toEqual(WORKING);
    expect(current()).toMatchObject({ key, cwd, projectId: 'p1' });
  });

  it('goes when another task becomes the open one', () => {
    boot();
    useProjects.setState({ activeTaskId: 'other' });
    expect(current()).toMatchObject({ key: 'other', cwd: '/elsewhere' });
  });
});

describe('picking a view', () => {
  it('closes the tabs the view has nothing for and opens its first changed file, once its files are in', async () => {
    boot();
    openEditor();
    useEditorTabs.getState().open(key, 'b.ts');
    editorWorkspace.selectView(key, COMMIT);
    expect(tabs().tabs).toEqual(['b.ts']);
    await showFiles('abc');
    expect(tabs().tabs).toEqual(['c.ts']);
    expect(tabs()).toMatchObject({ active: 'c.ts', preview: 'c.ts' });
  });

  it('closes nothing while one of its reads failed', async () => {
    failing.add('files:abc');
    boot();
    openEditor();
    useEditorTabs.getState().open(key, 'b.ts');
    editorWorkspace.selectView(key, COMMIT);
    await showFiles('abc');
    expect(tabs().tabs).toEqual(['b.ts']);
  });

  it('leaves in front a file of the view that already shows', async () => {
    boot();
    openEditor();
    useEditorTabs.getState().open(key, 'a.ts');
    editorWorkspace.selectView(key, COMMIT);
    await showFiles('abc');
    expect(tabs()).toMatchObject({ tabs: ['a.ts'], active: 'a.ts' });
  });

  it('keeps a tab with unsaved edits whatever the view', async () => {
    boot();
    openEditor();
    useEditorTabs.getState().open(key, 'b.ts');
    h.dirty.add(`${cwd}/b.ts`);
    editorWorkspace.selectView(key, COMMIT);
    await showFiles('abc');
    expect(tabs().tabs).toContain('b.ts');
  });

  it('waits for the editor to open', async () => {
    boot();
    useEditorTabs.getState().open(key, 'b.ts');
    editorWorkspace.selectView(key, COMMIT);
    await showFiles('abc');
    expect(tabs().tabs).toEqual(['b.ts']);
    openEditor();
    expect(tabs().tabs).toEqual(['c.ts']);
  });

  it('back on the working tree, opens nothing', async () => {
    boot();
    openEditor();
    useEditorTabs.getState().open(key, 'gone.ts', { preview: true });
    editorWorkspace.selectView(key, WORKING);
    await showFiles();
    expect(tabs().tabs).toEqual([]);
  });
});

describe('the files a view waits on', () => {
  it('are read by the workspace itself once the editor is open, whoever shows them or not', async () => {
    boot();
    openEditor();
    editorWorkspace.selectView(key, COMMIT);
    await settle();
    expect(tabs().active).toBe('c.ts');
  });

  it('on the working tree are the status of this folder: the last task’s is waited out', async () => {
    host.status = { cwd: '/elsewhere', files: [file('b.ts')] };
    boot();
    openEditor();
    useEditorTabs.getState().open(key, 'a.ts', { preview: true });
    editorWorkspace.selectView(key, WORKING);
    await showFiles();
    expect(tabs().tabs).toEqual(['a.ts']);
    host.gitRead(cwd, [file('b.ts')]);
    expect(tabs().tabs).toEqual([]);
  });
});

describe('a workspace that is not the open one', () => {
  it('takes no view and waits on nothing', () => {
    boot();
    editorWorkspace.selectView('nobody', COMMIT);
    expect(picked()).toEqual(WORKING);
    openEditor();
    expect(picked()).toEqual(WORKING);
  });

  it('a PR whose review lands after its task was left is not shown, even with the task open again', async () => {
    let land!: (result: unknown) => void;
    host.loadReview.mockReturnValue(new Promise((resolve) => (land = resolve)));
    boot();
    const shown = editorWorkspace.showPr(key, { provider: 'github', number: 7 });
    useProjects.setState({ activeTaskId: 'other' });
    useProjects.setState({ activeTaskId: key });
    land({ ok: true, review: review() });
    await expect(shown).resolves.toBe(false);
    expect(picked()).toEqual(WORKING);
  });
});

describe('a view restored from the last session', () => {
  it('falls back to the working tree when its commit is gone, and says so', async () => {
    boot();
    openEditor({ initialView: { kind: 'commit', hash: 'gone' } });
    expect(picked()).toEqual({ kind: 'commit', hash: 'gone' });
    await showFiles('gone');
    expect(picked()).toEqual(WORKING);
    expect(host.viewDropped).toHaveBeenCalledExactlyOnceWith(key);
  });

  it('stays on a commit that lists files', async () => {
    boot();
    openEditor({ initialView: COMMIT });
    await showFiles('abc');
    expect(picked()).toEqual(COMMIT);
  });

  it('stays on its commit when the listing fails to read: the next read may pass', async () => {
    failing.add('abc');
    boot();
    openEditor({ initialView: COMMIT });
    await showFiles('abc');
    expect(picked()).toEqual(COMMIT);
    expect(host.viewDropped).not.toHaveBeenCalled();
  });
});

describe('a target', () => {
  it('opens its file in its view', () => {
    boot();
    openEditor({ filePath: 'b.ts', initialView: COMMIT });
    expect(picked()).toEqual(COMMIT);
    expect(tabs().active).toBe('b.ts');
  });

  it('with no file and nothing open, opens the README once the paths are in', async () => {
    boot();
    openEditor();
    expect(tabs().tabs).toEqual([]);
    await showFiles();
    expect(tabs().active).toBe('README.md');
  });

  it('with no file, leaves the open tabs as they are', async () => {
    boot();
    useEditorTabs.getState().open(key, 'a.ts');
    openEditor();
    await showFiles();
    expect(tabs().tabs).toEqual(['a.ts']);
  });
});

describe('the task’s comments', () => {
  it('switching back to a task prunes only that task’s comments', async () => {
    boot();
    await showFiles();
    host.pruneComments.mockClear();
    useProjects.setState({ activeTaskId: 'other' });
    // Back, its listing still held: the prune names the task, whichever
    // task's comments the comment store holds by now.
    useProjects.setState({ activeTaskId: key });
    expect(host.pruneComments.mock.calls.map(([taskId]) => taskId)).toEqual([key]);
  });

  it('are not touched in a folder that is not the open task’s worktree', async () => {
    boot();
    useProjects.setState({ activeTaskId: null });
    editorWorkspace.open({ key: 'other', cwd, projectId: 'p1' });
    await showFiles();
    expect(host.pruneComments).not.toHaveBeenCalled();
  });

  it('are pruned of paths that are gone, once the working tree’s paths are known', async () => {
    boot();
    await showFiles();
    expect(host.pruneComments).toHaveBeenCalledExactlyOnceWith(
      key,
      new Set(['README.md', 'a.ts', 'b.ts']),
    );
  });

  it('are pruned again when the working tree’s files change on disk', async () => {
    boot();
    openEditor();
    await showFiles();
    listings.working = ['a.ts'];
    bus.emit('editor:treeChanged', { cwd });
    await settle();
    expect(host.pruneComments).toHaveBeenLastCalledWith(key, new Set(['a.ts']));
  });

  it('are left alone while the listing is empty', async () => {
    listings.working = [];
    boot();
    await showFiles();
    expect(host.pruneComments).not.toHaveBeenCalled();
  });
});

describe('showPr', () => {
  const PR = { provider: 'github', number: 7 } as const;

  it('shows the PR’s view at the head its review was last loaded at, loading nothing', async () => {
    host.reviewOf.mockReturnValue(review({ head: 'h2' }));
    boot();
    await expect(editorWorkspace.showPr(key, PR)).resolves.toBe(true);
    expect(host.reviewOf).toHaveBeenCalledWith('p1', cwd, PR);
    expect(host.loadReview).not.toHaveBeenCalled();
    expect(picked()).toEqual({ ...PR_VIEW, head: 'h2' });
  });

  it('loads a review Dash does not hold yet', async () => {
    host.loadReview.mockResolvedValue({ ok: true, review: review() });
    boot();
    await expect(editorWorkspace.showPr(key, PR)).resolves.toBe(true);
    expect(host.loadReview).toHaveBeenCalledWith('p1', cwd, 7);
    expect(picked()).toEqual(PR_VIEW);
  });

  it('says so, and keeps the view, when the review cannot be loaded', async () => {
    boot();
    await expect(editorWorkspace.showPr(key, PR)).resolves.toBe(false);
    expect(h.toastError).toHaveBeenCalledWith('Could not load PR #7', { description: 'offline' });
    expect(picked()).toEqual(WORKING);
  });

  it('keeps the view object when the PR already shows at that head', async () => {
    host.reviewOf.mockReturnValue(review());
    boot();
    await editorWorkspace.showPr(key, PR);
    const before = picked();
    await editorWorkspace.showPr(key, PR);
    expect(picked()).toBe(before);
  });

  it('shows nothing and says nothing once its signal aborted while the review loaded', async () => {
    let land!: (result: unknown) => void;
    host.loadReview.mockReturnValue(new Promise((resolve) => (land = resolve)));
    const leaving = new AbortController();
    boot();
    const shown = editorWorkspace.showPr(key, PR, leaving.signal);
    leaving.abort();
    land({ ok: true, review: review() });
    await expect(shown).resolves.toBe(false);
    expect(picked()).toEqual(WORKING);

    host.loadReview.mockReturnValue(new Promise((resolve) => (land = resolve)));
    const failing = editorWorkspace.showPr(key, PR, leaving.signal);
    land({ ok: false, error: 'offline' });
    await expect(failing).resolves.toBe(false);
    expect(h.toastError).not.toHaveBeenCalled();
  });

  it('does nothing without a project', async () => {
    boot();
    useWorkspace.setState({ current: { ...current()!, projectId: null } });
    await expect(editorWorkspace.showPr(key, PR)).resolves.toBe(false);
    expect(host.loadReview).not.toHaveBeenCalled();
  });
});

describe('the view picked', () => {
  it('reads back at once', () => {
    boot();
    editorWorkspace.selectView(key, COMMIT);
    expect(editorWorkspace.currentView(key)).toEqual(COMMIT);
  });

  it('is the working tree for a task with no workspace', () => {
    expect(editorWorkspace.currentView('nobody')).toEqual(WORKING);
  });
});

describe('revealComment', () => {
  const revealing = () => current()?.revealCommentId;

  it('in its own view opens the file and reveals, leaving the view as it is', () => {
    boot();
    editorWorkspace.revealComment(key, 'a.ts', 'c1', 'live');
    expect(picked()).toEqual(WORKING);
    expect(tabs().active).toBe('a.ts');
    expect(revealing()).toBe('c1');
    editorWorkspace.clearReveal(key);
    expect(revealing()).toBeNull();
  });

  it('a PR’s note opens only once the PR’s view shows', async () => {
    let land!: (result: unknown) => void;
    host.loadReview.mockReturnValue(new Promise((resolve) => (land = resolve)));
    boot();
    const shown = editorWorkspace.showPr(key, { provider: 'github', number: 7 });
    editorWorkspace.revealComment(key, 'a.ts', 'c1', 'pr:github:7');
    expect(tabs().tabs).toEqual([]);
    expect(revealing()).toBeNull();
    land({ ok: true, review: review() });
    await shown;
    expect(picked()).toEqual(PR_VIEW);
    expect(tabs().active).toBe('a.ts');
    expect(revealing()).toBe('c1');
  });

  it('a view of another scope arriving first drops it', () => {
    boot();
    editorWorkspace.revealComment(key, 'a.ts', 'c1', 'pr:github:7');
    editorWorkspace.selectView(key, COMMIT);
    editorWorkspace.selectView(key, PR_VIEW);
    expect(tabs().tabs).toEqual([]);
    expect(revealing()).toBeNull();
  });
});

describe('the open tabs’ files', () => {
  const held = () => h.retain.mock.lastCall;

  it('stay alive, shown or not, while the editor is open', () => {
    boot();
    useEditorTabs.getState().open(key, 'a.ts');
    expect(h.retain).not.toHaveBeenCalled();
    openEditor();
    useEditorTabs.getState().open(key, 'b.ts');
    expect(held()).toEqual([`tabs:${key}`, [`${cwd}/a.ts`, `${cwd}/b.ts`]]);
  });

  it('are let go when the editor closes', () => {
    boot();
    openEditor({ filePath: 'a.ts' });
    h.dirty.add(`${cwd}/a.ts`);
    useEditors.getState().close(cwd);
    expect(held()).toEqual([`tabs:${key}`, []]);
  });

  it('stay, the unsaved ones, when the task is switched away from with its editor open', () => {
    boot();
    openEditor({ filePath: 'a.ts' });
    useEditorTabs.getState().open(key, 'b.ts');
    h.dirty.add(`${cwd}/b.ts`);
    useProjects.setState({ activeTaskId: 'other' });
    expect(held()).toEqual([`tabs:${key}`, [`${cwd}/b.ts`]]);
  });

  it('a preview tab that is edited is kept', () => {
    boot();
    openEditor();
    useEditorTabs.getState().open(key, 'a.ts', { preview: true });
    expect(tabs().preview).toBe('a.ts');
    h.dirty.add(`${cwd}/a.ts`);
    for (const l of h.dirtyListeners) l();
    expect(tabs().preview).toBeNull();
  });
});

describe('closing the editor', () => {
  it('passes with nothing unsaved', async () => {
    boot();
    openEditor({ filePath: 'a.ts' });
    await expect(mayCloseEditor(cwd)).resolves.toBe(true);
    expect(h.confirm).not.toHaveBeenCalled();
  });

  it('asks once about unsaved edits, and holds when they are kept', async () => {
    boot();
    openEditor({ filePath: 'a.ts' });
    h.dirty.add(`${cwd}/a.ts`);
    h.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await expect(mayCloseEditor(cwd)).resolves.toBe(false);
    await expect(mayCloseEditor(cwd)).resolves.toBe(true);
    await expect(mayCloseEditor(cwd)).resolves.toBe(true);
    expect(h.confirm).toHaveBeenCalledTimes(2);
  });

  it('asks again in an editor opened afresh', async () => {
    boot();
    openEditor({ filePath: 'a.ts' });
    h.dirty.add(`${cwd}/a.ts`);
    h.confirm.mockResolvedValue(true);
    await mayCloseEditor(cwd);
    useEditors.getState().close(cwd);
    openEditor({ filePath: 'a.ts' });
    await mayCloseEditor(cwd);
    expect(h.confirm).toHaveBeenCalledTimes(2);
  });
});
