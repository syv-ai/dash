import { describe, expect, it } from 'vitest';
import {
  firstChangedTreeFile,
  firstListedChange,
  firstTreeFile,
  normalViews,
  pickView,
  sidebarViewAvailable,
  sidebarViewOnMode,
  viewForMode,
  viewOnExit,
  editorViewOnPick,
} from '../sidebarState';
import { SIDEBAR_VIEWS, viewOf, type TabView, type ViewsAvailable } from '../sidebarViews';
import { HIDEABLE_TABS } from '@shared/sidebarTabs';

describe('pickView', () => {
  const pick = (
    current: TabView | 'details',
    next: TabView,
    expanded: boolean,
    {
      changesOnly = false,
      listedChanges = 3,
      openThread = true,
      reselect = true,
    }: {
      changesOnly?: boolean;
      listedChanges?: number;
      openThread?: boolean;
      reselect?: boolean;
    } = {},
  ) => pickView({ current, next, reselect, expanded, changesOnly, listedChanges, openThread });

  it('does nothing on a single click of the current view', () => {
    expect(pick('files', 'files', true, { reselect: false })).toBe('none');
    expect(pick('files', 'files', false, { reselect: false })).toBe('none');
  });

  it("doesn't expand on Agent, whose files open outside the task's editor", () => {
    expect(pick('agent', 'agent', false)).toBe('none');
    expect(pick('agent', 'agent', true)).toBe('narrow');
    expect(pick('files', 'agent', true)).toBe('select');
  });

  it("doesn't expand on Issues or PRs, which list no files", () => {
    for (const view of ['issues', 'prs'] as const) {
      expect(pick(view, view, false)).toBe('none');
      expect(pick(view, view, true)).toBe('narrow');
      expect(pick('files', view, false)).toBe('select');
    }
  });

  it('goes narrow when the expanded view is picked again', () => {
    expect(pick('files', 'files', true)).toBe('narrow');
    expect(pick('files', 'files', true, { changesOnly: true, listedChanges: 0 })).toBe('narrow');
  });

  it('expands when the narrow view is picked again (never collapses)', () => {
    expect(pick('files', 'files', false)).toBe('expand');
    expect(pick('files', 'files', false, { changesOnly: true })).toBe('expand');
    expect(pick('history', 'history', false)).toBe('expand');
    expect(pick('overview', 'overview', false)).toBe('expand');
    expect(pick('threads', 'threads', false)).toBe('expand');
  });

  it('does nothing when a narrow Files listing no changes is picked again', () => {
    expect(pick('files', 'files', false, { changesOnly: true, listedChanges: 0 })).toBe('none');
  });

  it('expands Files on all files whatever it lists, and History whatever is changed', () => {
    expect(pick('files', 'files', false, { listedChanges: 0 })).toBe('expand');
    expect(pick('history', 'history', false, { changesOnly: true, listedChanges: 0 })).toBe(
      'expand',
    );
  });

  it('expands Overview narrow whatever Files lists', () => {
    expect(
      pick('overview', 'overview', false, {
        changesOnly: true,
        listedChanges: 0,
        openThread: false,
      }),
    ).toBe('expand');
  });

  it('does nothing when a narrow Threads without an open thread is picked again', () => {
    expect(pick('threads', 'threads', false, { openThread: false })).toBe('none');
    expect(pick('threads', 'threads', true, { openThread: false })).toBe('narrow');
  });

  it('shows another view without changing the state, whatever Files lists', () => {
    expect(pick('history', 'files', false)).toBe('select');
    expect(pick('files', 'history', true)).toBe('select');
    expect(pick('history', 'files', true, { changesOnly: true, listedChanges: 0 })).toBe('select');
    expect(pick('files', 'threads', true, { openThread: false })).toBe('select');
  });

  it('shows the view picked from the details', () => {
    expect(pick('details', 'files', true)).toBe('select');
    expect(pick('details', 'files', false)).toBe('select');
  });
});

describe('firstListedChange', () => {
  const change = (path: string, staged = false) => ({ path, staged });

  it('lists staged changes first', () => {
    expect(firstListedChange([change('a.ts'), change('z.ts', true)])?.path).toBe('z.ts');
  });

  it('puts a folder ahead of the files beside it, depth first', () => {
    expect(
      firstListedChange([change('README.md'), change('src/b/c.ts'), change('src/a.ts')])?.path,
    ).toBe('src/b/c.ts');
  });

  it('orders folders by name and files by code unit, as the tree does', () => {
    expect(firstListedChange([change('Zeta/x.ts'), change('alpha/y.ts')])?.path).toBe('alpha/y.ts');
    expect(firstListedChange([change('package.json'), change('README.md')])?.path).toBe(
      'README.md',
    );
  });

  it('is null with nothing changed', () => {
    expect(firstListedChange([])).toBeNull();
  });
});

describe('firstTreeFile', () => {
  it('takes the first file at the shallowest level, folders folded', () => {
    expect(firstTreeFile(['src/a.ts', 'docs/x.md', 'package.json', 'README.md'])).toBe('README.md');
  });

  it('goes a level down when the root holds only folders', () => {
    expect(firstTreeFile(['src/z.ts', 'docs/x.md', 'src/deep/a.ts'])).toBe('docs/x.md');
  });

  it('is null for an empty repo', () => {
    expect(firstTreeFile([])).toBeNull();
  });
});

describe('firstChangedTreeFile', () => {
  it('takes the tree’s first file with its folders unfolded', () => {
    expect(firstChangedTreeFile(['README.md', 'src/b.ts', 'src/a/c.ts'])).toBe('src/a/c.ts');
  });

  it('is null with no files', () => {
    expect(firstChangedTreeFile([])).toBeNull();
  });
});

describe('sidebarViewOnMode', () => {
  const on = (view: TabView | 'details', was?: boolean, now?: boolean) =>
    sidebarViewOnMode({ view, was, now });

  it('shows Overview for a task found in review mode, or one entering it', () => {
    expect(on('files', undefined, true)).toBe('overview');
    expect(on('files', false, true)).toBe('overview');
    expect(on('details', false, true)).toBe('overview');
  });

  it('shows the view review mode was entered on, only as it starts', () => {
    const land = (was: boolean | undefined, landOn: 'files' | 'threads' | 'history') =>
      sidebarViewOnMode({ view: 'prs', was, now: true, landOn });
    expect(land(false, 'files')).toBe('files');
    expect(land(false, 'threads')).toBe('threads');
    expect(land(false, 'history')).toBe('history');
    expect(land(true, 'files')).toBe('overview');
  });

  it('keeps the view while the mode holds, or before it is known', () => {
    expect(on('files', true, true)).toBe('files');
    expect(on('files', undefined, undefined)).toBe('files');
    expect(on('history', undefined, false)).toBe('history');
  });

  it('keeps Threads, History and Details while the mode holds, and History as it ends', () => {
    expect(on('threads', true, true)).toBe('threads');
    expect(on('history', true, true)).toBe('history');
    expect(on('details', true, true)).toBe('details');
    expect(on('history', true, false)).toBe('history');
  });

  it('leaves Overview and Threads for Files while the mode is unknown', () => {
    expect(on('overview', undefined, undefined)).toBe('files');
    expect(on('threads', undefined, undefined)).toBe('files');
  });

  it("leaves Agent for Overview in review mode; it is normal mode's alone", () => {
    expect(on('agent', true, true)).toBe('overview');
    expect(on('agent', false, true)).toBe('overview');
    expect(on('agent', true, false)).toBe('agent');
    expect(on('agent', undefined, undefined)).toBe('agent');
  });

  it("leaves Issues and PRs for Overview on entering review mode; they are normal mode's alone", () => {
    for (const view of ['issues', 'prs'] as const) {
      expect(on(view, false, true)).toBe('overview');
      expect(on(view, true, true)).toBe('overview');
      expect(on(view, undefined, false)).toBe(view);
    }
  });

  it('leaves Overview and Threads for Files once review mode ends; they are its alone', () => {
    expect(on('overview', true, false)).toBe('files');
    expect(on('threads', true, false)).toBe('files');
    expect(on('files', true, false)).toBe('files');
    expect(on('details', true, false)).toBe('details');
  });

  it('always shows a view the mode shown has a tab for, normal mode while it is unknown', () => {
    const modes = [undefined, false, true];
    for (const view of [...SIDEBAR_VIEWS.map((v) => v.id), 'details' as const])
      for (const was of modes)
        for (const now of modes) {
          const shown = on(view, was, now);
          const mode = shown === 'details' ? 'both' : viewOf(shown).mode;
          expect(mode, `${view}: ${was} → ${now}`).not.toBe(now ? 'normal' : 'review');
        }
  });
});

describe('normalViews', () => {
  const views = (git: boolean, issues: boolean, prs: boolean) =>
    normalViews({ has: { git, issues, prs }, hidden: [], visiting: null });

  it('lists Issues on a forge that has them and PRs while the branch has any, in that order', () => {
    expect(views(true, false, false)).toEqual(['files', 'history', 'agent']);
    expect(views(true, true, false)).toEqual(['files', 'history', 'agent', 'issues']);
    expect(views(true, false, true)).toEqual(['files', 'history', 'agent', 'prs']);
    expect(views(true, true, true)).toEqual(['files', 'history', 'agent', 'issues', 'prs']);
  });

  it("gives a plain folder's task Files and Agent alone", () => {
    expect(views(false, false, false)).toEqual(['files', 'agent']);
    expect(views(false, true, true)).toEqual(['files', 'agent']);
  });

  it('leaves out what the person hides, but for a hidden view shown for this visit', () => {
    const has = { git: true, issues: false, prs: true };
    const hidden = ['history', 'issues', 'prs'] as const;
    expect(normalViews({ has, hidden, visiting: null })).toEqual(['files', 'agent']);
    expect(normalViews({ has, hidden, visiting: 'history' })).toEqual([
      'files',
      'history',
      'agent',
    ]);
    // A visit gives no view the task has nothing for.
    expect(normalViews({ has, hidden, visiting: 'issues' })).toEqual(['files', 'agent']);
  });

  it('can hide every view but Files', () => {
    const has = { git: true, issues: true, prs: true };
    expect(normalViews({ has, hidden: HIDEABLE_TABS, visiting: null })).toEqual(['files']);
  });
});

describe('sidebarViewAvailable', () => {
  const available = (view: TabView | 'details', has: ViewsAvailable) =>
    sidebarViewAvailable(view, { has, hidden: [], visiting: null });
  const git = { git: true, issues: true, prs: true };
  it('leaves PRs for Files once the tab goes, and keeps any other view', () => {
    expect(available('prs', { ...git, prs: false })).toBe('files');
    expect(available('prs', git)).toBe('prs');
    expect(available('history', { ...git, prs: false })).toBe('history');
    expect(available('details', { ...git, prs: false })).toBe('details');
  });

  it('leaves Issues for Files once the remote is on no forge that has them', () => {
    expect(available('issues', { ...git, issues: false })).toBe('files');
    expect(available('issues', { ...git, prs: false })).toBe('issues');
  });

  it("leaves git's views for Files once the folder has no git", () => {
    const plain = { git: false, issues: true, prs: true };
    expect(available('history', plain)).toBe('files');
    expect(available('issues', plain)).toBe('files');
    expect(available('prs', plain)).toBe('files');
    expect(available('agent', plain)).toBe('agent');
    expect(available('overview', plain)).toBe('overview');
    expect(available('threads', plain)).toBe('threads');
    expect(available('files', plain)).toBe('files');
    expect(available('details', plain)).toBe('details');
  });
});

describe('editorViewOnPick', () => {
  it("leaves History's commit for the PR in review mode, the working tree otherwise", () => {
    expect(editorViewOnPick({ reviewing: true, to: 'files', viewKind: 'commit' })).toBe('pr');
    expect(editorViewOnPick({ reviewing: false, to: 'files', viewKind: 'commit' })).toBe('working');
  });

  it('keeps the view on History, and any view that is not a commit', () => {
    expect(editorViewOnPick({ reviewing: true, to: 'history', viewKind: 'commit' })).toBeNull();
    expect(editorViewOnPick({ reviewing: true, to: 'overview', viewKind: 'pr' })).toBeNull();
    expect(editorViewOnPick({ reviewing: false, to: 'files', viewKind: 'working' })).toBeNull();
  });
});

describe('viewForMode', () => {
  const pr = (number: number, head = 'h1') =>
    ({ kind: 'pr', provider: 'github', number, base: 'b1', head }) as const;
  const mode = { provider: 'github', number: 4 };

  it("shows the mode's PR in place of the working tree or another PR", () => {
    expect(viewForMode({ mode, view: { kind: 'working' }, review: null })).toBe('pr');
    expect(viewForMode({ mode, view: pr(7), review: null })).toBe('pr');
  });

  it('follows the head its review was reloaded at (a push)', () => {
    expect(viewForMode({ mode, view: pr(4), review: { base: 'b1', head: 'h2' } })).toBe('pr');
    expect(viewForMode({ mode, view: pr(4), review: { base: 'b1', head: 'h1' } })).toBeNull();
    expect(viewForMode({ mode, view: pr(4), review: null })).toBeNull();
  });

  it('leaves a commit picked in History', () => {
    expect(viewForMode({ mode, view: { kind: 'commit' }, review: null })).toBeNull();
  });

  it("returns a PR's view to the working tree out of review mode", () => {
    expect(viewForMode({ mode: null, view: pr(4), review: null })).toBe('working');
    expect(viewForMode({ mode: null, view: { kind: 'commit' }, review: null })).toBeNull();
    expect(viewForMode({ mode: null, view: { kind: 'working' }, review: null })).toBeNull();
  });
});

describe('viewOnExit', () => {
  it('returns to the working tree from the PR and from a PR commit', () => {
    expect(viewOnExit('pr')).toBe('working');
    expect(viewOnExit('commit')).toBe('working');
    expect(viewOnExit('working')).toBeNull();
  });

  it('applies however the mode ends, on the render it ends', () => {
    const ended = (
      view:
        | { kind: 'working' | 'commit' }
        | { kind: 'pr'; provider: string; number: number; base: string; head: string },
    ) => viewForMode({ mode: null, ended: true, view, review: null });
    expect(ended({ kind: 'commit' })).toBe('working');
    expect(ended({ kind: 'pr', provider: 'github', number: 4, base: 'b1', head: 'h1' })).toBe(
      'working',
    );
    expect(ended({ kind: 'working' })).toBeNull();
  });
});
