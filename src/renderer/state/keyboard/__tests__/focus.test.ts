import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Teardown } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { CURSOR_SKIP, focus, type PaneKind } from '../focus';

/*
 * A page of fake elements: enough of the DOM for the tracker (closest,
 * contains, focus, a tab stop's query, attributes), with `document` stubbed
 * over it. Focusing an element is a focus event too, as on the page.
 */

const page = { activeElement: null as El | null, body: null as El | null };

class El {
  children: El[] = [];
  parent: El | null = null;
  attrs = new Map<string, string>();
  dataset: Record<string, string> = {};
  /** False: focusing it does nothing (hidden, or not yet able to). */
  takesFocus = true;
  /** False: rendered under `display: none` (a folded column), though still on the page. */
  visible = true;
  /** Its box on the page; all zero: not shown. */
  rect = { left: 0, top: 0, right: 0, bottom: 0 };

  constructor(attrs: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
  }
  add(...kids: El[]): this {
    for (const kid of kids) {
      kid.parent = this;
      this.children.push(kid);
    }
    return this;
  }
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  get parentElement(): El | null {
    return this.parent;
  }
  get isConnected(): boolean {
    return this === page.body || (this.parent?.isConnected ?? false);
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    if (name.startsWith('data-')) this.dataset[name.slice(5)] = value;
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }
  /** `[name]` or `[name="value"]`, or a list of them. */
  closest(selector: string): El | null {
    const matches = selector.split(/,\s*/).some((one) => {
      const [, name, value] = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(one) ?? [];
      return (
        !!name && this.attrs.has(name) && (value === undefined || this.attrs.get(name) === value)
      );
    });
    if (matches) return this;
    return this.parent?.closest(selector) ?? null;
  }
  contains(other: El | null): boolean {
    for (let at = other; at; at = at.parent) if (at === this) return true;
    return false;
  }
  querySelector(selector: string): El | null {
    if (selector !== '[tabindex="0"]') throw new Error(`unexpected selector ${selector}`);
    for (const kid of this.children) {
      if (kid.getAttribute('tabindex') === '0') return kid;
      const deeper = kid.querySelector(selector);
      if (deeper) return deeper;
    }
    return null;
  }
  getBoundingClientRect() {
    const { left, top, right, bottom } = this.rect;
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }
  checkVisibility(): boolean {
    return this.visible && (this.parent?.checkVisibility() ?? true);
  }
  focus(): void {
    if (!this.takesFocus || !this.isConnected || !this.checkVisibility()) return;
    page.activeElement = this;
    focus.note(this as unknown as Element);
  }
}

const asHtml = (el: El) => el as unknown as HTMLElement;

const teardowns: Teardown[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  page.body = new El();
  page.activeElement = page.body;
  vi.stubGlobal('document', page);
  useProjects.setState({ activeTaskId: 't1' });
});
afterEach(() => {
  for (const teardown of teardowns.splice(0)) teardown();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A pane's root with `rows` inside, on the page and registered. */
function pane(id: string, kind: PaneKind, rows = 2, opts: { focus?: () => boolean | void } = {}) {
  const root = new El({ 'data-pane': id });
  const items = Array.from({ length: rows }, (_, i) => new El({ tabindex: i === 0 ? '0' : '-1' }));
  root.add(...items);
  page.body!.add(root);
  teardowns.push(focus.register({ id, kind, el: asHtml(root), ...opts }));
  return { root, items };
}

describe('focus', () => {
  it('finds the registered pane holding the active element', () => {
    const { items } = pane('editor:0', 'editor');
    items[1]!.focus();
    expect(focus.pane()?.id).toBe('editor:0');
  });

  it('is null on <body>, outside any pane, and in a pane not registered', () => {
    expect(focus.pane()).toBeNull();
    const loose = new El({ tabindex: '0' });
    const stray = new El({ 'data-pane': 'list' }).add(new El({ tabindex: '0' }));
    page.body!.add(loose, stray);
    loose.focus();
    expect(focus.pane()).toBeNull();
    stray.children[0]!.focus();
    expect(focus.pane()).toBeNull();
  });

  it('a second registration of an id replaces the first, and the first’s teardown leaves the second in place', () => {
    const first = new El({ 'data-pane': 'agent' }).add(new El({ tabindex: '0' }));
    const second = new El({ 'data-pane': 'agent' }).add(new El({ tabindex: '0' }));
    page.body!.add(first, second);
    const dropFirst = focus.register({ id: 'agent', kind: 'agentTerminal', el: asHtml(first) });
    teardowns.push(focus.register({ id: 'agent', kind: 'agentTerminal', el: asHtml(second) }));
    dropFirst();
    expect(focus.get('agent')?.el).toBe(second);
    second.children[0]!.focus();
    expect(focus.pane()?.el).toBe(second);
    first.children[0]!.focus();
    expect(focus.pane()).toBeNull();
  });

  it('the second’s teardown brings back the first', () => {
    const first = new El({ 'data-pane': 'agent' }).add(new El({ tabindex: '0' }));
    page.body!.add(first);
    teardowns.push(focus.register({ id: 'agent', kind: 'agentTerminal', el: asHtml(first) }));
    focus.register({ id: 'agent', kind: 'agentTerminal', el: asHtml(new El()) })();
    first.children[0]!.focus();
    expect(focus.pane()?.el).toBe(first);
  });
});

describe('focus.to', () => {
  it('focuses the element last focused in the pane, else its tab stop', () => {
    const list = pane('list', 'sidebarList', 3);
    pane('agent', 'agentTerminal');
    expect(focus.to('list')).toBe(true);
    expect(page.activeElement).toBe(list.items[0]);
    list.items[2]!.focus();
    focus.to('agent');
    expect(focus.to('list')).toBe(true);
    expect(page.activeElement).toBe(list.items[2]);
  });

  it('never comes back to a search box: focus there forgets the cursor, so the list’s tab stop takes it', () => {
    const list = pane('list', 'sidebarList', 3);
    pane('agent', 'agentTerminal');
    const box = new El({ ...CURSOR_SKIP });
    list.root.add(box);
    list.items[2]!.focus();
    box.focus();
    focus.to('agent');
    expect(focus.to('list')).toBe(true);
    expect(page.activeElement).toBe(list.items[0]);
  });

  it('uses the pane’s own focus first, and the default when that doesn’t land', () => {
    const own = vi.fn();
    const { items } = pane('agent', 'agentTerminal', 2, { focus: own });
    expect(focus.to('agent')).toBe(true);
    expect(own).toHaveBeenCalled();
    expect(page.activeElement).toBe(items[0]);
  });

  it('takes the default at once when the pane’s own focus has nothing to focus yet', () => {
    const { items } = pane('editor:0', 'editor', 2, { focus: () => false });
    expect(focus.to('editor:0')).toBe(true);
    expect(page.activeElement).toBe(items[0]);
  });

  it('is false for a pane not registered, or one that can’t take focus', () => {
    expect(focus.to('details')).toBe(false);
    const { items } = pane('details', 'details', 1);
    items[0]!.takesFocus = false;
    expect(focus.to('details')).toBe(false);
  });
});

describe('focus.enter and back', () => {
  it('back returns to the exact element enter left', () => {
    const list = pane('list', 'sidebarList', 3);
    const editor = pane('editor:0', 'editor');
    list.items[2]!.focus();
    focus.enter('editor:0');
    expect(page.activeElement).toBe(editor.items[0]);
    expect(focus.canGoBack()).toBe(true);
    expect(focus.back()).toBe(true);
    expect(page.activeElement).toBe(list.items[2]);
  });

  it('back with the element gone lands on its pane’s cursor', () => {
    const list = pane('list', 'sidebarList', 3);
    pane('editor:0', 'editor');
    list.items[2]!.focus();
    focus.enter('editor:0');
    list.items[2]!.remove();
    expect(focus.back()).toBe(true);
    expect(page.activeElement).toBe(list.items[0]);
  });

  it('back with no opener is false', () => {
    const { items } = pane('editor:0', 'editor');
    items[0]!.focus();
    expect(focus.canGoBack()).toBe(false);
    expect(focus.back()).toBe(false);
  });

  it('enter waits for a pane that registers later, up to 1500 ms', () => {
    const list = pane('list', 'sidebarList');
    list.items[0]!.focus();
    focus.enter('editor:0');
    vi.advanceTimersByTime(200);
    const editor = pane('editor:0', 'editor');
    vi.advanceTimersByTime(20);
    expect(page.activeElement).toBe(editor.items[0]);

    list.items[0]!.focus();
    focus.enter('editor:1');
    vi.advanceTimersByTime(1600);
    pane('editor:1', 'editor');
    vi.advanceTimersByTime(100);
    expect(page.activeElement).toBe(list.items[0]);
  });

  it('a landing waits for the pane’s own focus to have its target, not its tab stop, until the wait ends', () => {
    const list = pane('list', 'sidebarList');
    let mounted = false;
    const editor = pane('editor:0', 'editor', 2, {
      focus: () => mounted && (editor.items[1]!.focus(), true),
    });
    list.items[0]!.focus();
    focus.enter('editor:0');
    vi.advanceTimersByTime(100);
    expect(page.activeElement).toBe(list.items[0]);
    mounted = true;
    vi.advanceTimersByTime(20);
    expect(page.activeElement).toBe(editor.items[1]);

    mounted = false;
    list.items[0]!.focus();
    focus.enter('editor:0');
    vi.advanceTimersByTime(1600);
    expect(focus.pane()?.id).toBe('editor:0');
  });

  it('an opener goes once focus leaves its pane other than by back', () => {
    const list = pane('list', 'sidebarList', 3);
    const editor = pane('editor:0', 'editor');
    list.items[0]!.focus();
    focus.enter('editor:0');
    list.items[1]!.focus();
    editor.items[0]!.focus();
    expect(focus.canGoBack()).toBe(false);
    expect(focus.back()).toBe(false);
    expect(page.activeElement).toBe(editor.items[0]);
  });

  it('an opener goes with its pane, but not with its task going off screen', () => {
    const list = pane('list', 'sidebarList', 3);
    const root = () => new El({ 'data-pane': 'editor:0' }).add(new El({ tabindex: '0' }));
    let editor = root();
    page.body!.add(editor);
    let drop = focus.register({ id: 'editor:0', kind: 'editor', el: asHtml(editor) });
    list.items[2]!.focus();
    focus.enter('editor:0');
    useProjects.setState({ activeTaskId: 't2' });
    editor.remove();
    drop();
    useProjects.setState({ activeTaskId: 't1' });
    editor = root();
    page.body!.add(editor);
    drop = focus.register({ id: 'editor:0', kind: 'editor', el: asHtml(editor) });
    focus.to('editor:0');
    expect(focus.canGoBack()).toBe(true);

    list.items[2]!.focus();
    focus.enter('editor:0');
    editor.remove();
    drop();
    vi.advanceTimersByTime(0);
    editor = root();
    page.body!.add(editor);
    teardowns.push(focus.register({ id: 'editor:0', kind: 'editor', el: asHtml(editor) }));
    focus.to('editor:0');
    expect(focus.canGoBack()).toBe(false);
  });

  it('an opener outlasts its pane registering again at once (a remount)', () => {
    const list = pane('list', 'sidebarList', 3);
    const editor = new El({ 'data-pane': 'editor:0' }).add(new El({ tabindex: '0' }));
    page.body!.add(editor);
    const props = { id: 'editor:0', kind: 'editor' as const, el: asHtml(editor) };
    list.items[2]!.focus();
    focus.enter('editor:0');
    focus.register(props)();
    teardowns.push(focus.register(props));
    vi.advanceTimersByTime(20);
    expect(focus.pane()?.id).toBe('editor:0');
    expect(focus.back()).toBe(true);
    expect(page.activeElement).toBe(list.items[2]);
  });

  it('a chain of opens comes back one pane at a time', () => {
    const list = pane('list', 'sidebarList', 3);
    const editor = pane('editor:0', 'editor');
    const details = pane('details', 'details');
    list.items[2]!.focus();
    focus.enter('editor:0');
    focus.enter('details');
    expect(page.activeElement).toBe(details.items[0]);
    expect(focus.back()).toBe(true);
    expect(page.activeElement).toBe(editor.items[0]);
    expect(focus.back()).toBe(true);
    expect(page.activeElement).toBe(list.items[2]);
  });

  it('a pending landing gives way to the user’s next key, and to cancelLanding', () => {
    const list = pane('list', 'sidebarList', 3);
    list.items[0]!.focus();
    focus.enter('editor:0');
    vi.advanceTimersByTime(100);
    focus.input('key');
    list.items[1]!.focus();
    pane('editor:0', 'editor');
    vi.advanceTimersByTime(100);
    expect(page.activeElement).toBe(list.items[1]);

    focus.enter('editor:1');
    focus.cancelLanding();
    pane('editor:1', 'editor');
    vi.advanceTimersByTime(100);
    expect(page.activeElement).toBe(list.items[1]);
  });

  it('a landing leaves focus in a dialog, whether it opened before or while the landing waits', () => {
    const dialog = new El({ role: 'dialog' });
    const field = new El();
    dialog.add(field);
    page.body!.add(dialog);

    field.focus();
    focus.resume('t1');
    pane('agent', 'agentTerminal');
    vi.advanceTimersByTime(1600);
    expect(page.activeElement).toBe(field);

    page.activeElement = page.body;
    focus.enter('editor:0');
    vi.advanceTimersByTime(100);
    field.focus();
    pane('editor:0', 'editor');
    vi.advanceTimersByTime(1600);
    expect(page.activeElement).toBe(field);
  });

  it('a landing goes on from a dialog in its exit (a Go to… pick from a box opened with nothing focused)', () => {
    const dialog = new El({ role: 'dialog', 'data-state': 'closed' });
    const row = new El();
    page.body!.add(dialog.add(row));
    row.focus();
    const drawer = pane('drawer', 'shellDrawer');
    focus.land('drawer');
    expect(page.activeElement).toBe(drawer.items[0]);
  });
});

describe('what a pane answers', () => {
  it('a list inside a pane answers for the row its cursor is on, the pane for the rest', () => {
    const own = vi.fn();
    const root = new El({ 'data-pane': 'list' });
    const tree = new El();
    const rows = [new El({ 'data-key': 'a' }), new El({ 'data-key': 'b' })];
    const field = new El();
    root.add(tree.add(...rows), field);
    page.body!.add(root);
    teardowns.push(
      focus.register({
        id: 'list',
        kind: 'sidebarList',
        el: asHtml(root),
        handlers: () => ({ act: own, close: own }),
      }),
    );
    const acted: string[] = [];
    teardowns.push(
      focus.offer(asHtml(tree), (cursor) => ({ act: () => acted.push(cursor.dataset.key!) })),
    );
    const list = focus.get('list')!;
    rows[1]!.focus();
    focus.handlerIn(list, 'act')?.();
    expect(acted).toEqual(['b']);
    expect(focus.handlerIn(list, 'close')).toBe(own);
    // The cursor stays the row while focus is elsewhere (a palette, a menu).
    page.activeElement = page.body;
    focus.handlerIn(list, 'act')?.();
    expect(acted).toEqual(['b', 'b']);
    field.focus();
    expect(focus.handlerIn(list, 'act')).toBe(own);
  });

  it('an offer ends with its teardown', () => {
    const root = new El({ 'data-pane': 'list' });
    const row = new El({ 'data-key': 'a' });
    root.add(row);
    page.body!.add(root);
    teardowns.push(focus.register({ id: 'list', kind: 'sidebarList', el: asHtml(root) }));
    focus.offer(asHtml(root), () => ({ act: () => {} }))();
    row.focus();
    expect(focus.handlerIn(focus.get('list')!, 'act')).toBeUndefined();
  });
});

describe('task memory', () => {
  it('lastPane is per task, and a task never visited has none', () => {
    const list = pane('list', 'sidebarList');
    const agent = pane('agent', 'agentTerminal');
    list.items[0]!.focus();
    useProjects.setState({ activeTaskId: 't2' });
    agent.items[0]!.focus();
    expect(focus.lastPane('t1')).toBe('list');
    expect(focus.lastPane('t2')).toBe('agent');
    expect(focus.lastPane('t3')).toBeNull();
  });

  it('focus in an app-wide pane is no task’s last pane', () => {
    const agent = pane('agent', 'agentTerminal');
    const sidebar = pane('appSidebar', 'appSidebar');
    agent.items[0]!.focus();
    sidebar.items[0]!.focus();
    expect(focus.lastPane('t1')).toBe('agent');
  });

  it('resume lands on the task’s last pane, else the agent terminal', () => {
    const list = pane('list', 'sidebarList');
    const agent = pane('agent', 'agentTerminal');
    list.items[0]!.focus();
    agent.items[0]!.focus();
    list.items[0]!.focus();
    useProjects.setState({ activeTaskId: 't9' });
    focus.resume('t1');
    expect(page.activeElement).toBe(list.items[0]);
    focus.resume('t9');
    expect(page.activeElement).toBe(agent.items[0]);
  });

  it('a switch kept from the app sidebar leaves focus there, once', () => {
    const sidebar = pane('appSidebar', 'appSidebar');
    const agent = pane('agent', 'agentTerminal');
    sidebar.items[1]!.focus();
    focus.keepOnSwitch('t2');
    focus.resume('t2');
    expect(page.activeElement).toBe(sidebar.items[1]);
    focus.resume('t2');
    expect(page.activeElement).toBe(agent.items[0]);
  });

  it('a kept switch that never came keeps no later one', () => {
    const sidebar = pane('appSidebar', 'appSidebar');
    const agent = pane('agent', 'agentTerminal');
    sidebar.items[0]!.focus();
    focus.keepOnSwitch('t1');
    focus.resume('t3');
    expect(page.activeElement).toBe(agent.items[0]);
    sidebar.items[0]!.focus();
    focus.resume('t1');
    expect(page.activeElement).toBe(agent.items[0]);
  });

  it('heal moves focus off <body>, and does nothing otherwise', () => {
    const list = pane('list', 'sidebarList');
    const agent = pane('agent', 'agentTerminal');
    list.items[1]!.focus();
    page.activeElement = page.body;
    focus.heal();
    expect(page.activeElement).toBe(list.items[1]);

    useProjects.setState({ activeTaskId: 't5' });
    page.activeElement = page.body;
    focus.heal();
    expect(page.activeElement).toBe(agent.items[0]);

    list.items[0]!.focus();
    focus.heal();
    expect(page.activeElement).toBe(list.items[0]);
  });

  it('heal waits for the task’s pane while it is on screen with nothing to take focus yet', () => {
    const list = pane('list', 'sidebarList', 1);
    const agent = pane('agent', 'agentTerminal');
    const row = list.items[0]!;
    row.focus();
    row.remove();
    page.activeElement = page.body;
    focus.heal();
    expect(page.activeElement).toBe(page.body);
    const loaded = new El({ tabindex: '0' });
    list.root.add(loaded);
    vi.advanceTimersByTime(16);
    expect(page.activeElement).toBe(loaded);

    loaded.remove();
    page.activeElement = page.body;
    focus.heal();
    vi.advanceTimersByTime(1520);
    expect(page.activeElement).toBe(agent.items[0]);
  });

  it('a pane leaving with focus in it hands focus on', () => {
    pane('agent', 'agentTerminal');
    const root = new El({ 'data-pane': 'details' }).add(new El({ tabindex: '0' }));
    page.body!.add(root);
    const drop = focus.register({ id: 'details', kind: 'details', el: asHtml(root) });
    root.children[0]!.focus();
    root.remove();
    page.activeElement = page.body;
    drop();
    vi.advanceTimersByTime(0);
    expect(focus.pane()?.id).toBe('agent');
  });

  it('an element leaving the page with focus in it hands focus on, once the page has settled', () => {
    const list = pane('list', 'sidebarList', 3);
    pane('agent', 'agentTerminal');
    const row = list.items[2]!;
    row.focus();
    row.remove();
    page.activeElement = page.body;
    focus.lost(row as unknown as Element);
    expect(page.activeElement).toBe(page.body);
    vi.advanceTimersByTime(0);
    expect(page.activeElement).toBe(list.items[0]);
  });

  it('a roving list’s row going while its list stays is the list’s to resolve (a row scrolled out of its window)', () => {
    const list = pane('list', 'sidebarList', 1);
    pane('agent', 'agentTerminal');
    const rows = new El({ 'data-roving-list': '' });
    const row = new El({ tabindex: '-1' });
    list.root.add(rows.add(row));
    row.focus();
    focus.lost(row as unknown as Element);
    row.remove();
    page.activeElement = page.body;
    vi.advanceTimersByTime(1520);
    expect(page.activeElement).toBe(page.body);

    const again = new El({ tabindex: '-1' });
    rows.add(again);
    again.focus();
    focus.lost(again as unknown as Element);
    rows.remove();
    page.activeElement = page.body;
    vi.advanceTimersByTime(0);
    expect(page.activeElement).toBe(list.items[0]);
  });

  it('an element hidden under focus (its column folded away) hands focus on, once the page has settled, its roving list still there', () => {
    const list = pane('list', 'sidebarList', 1);
    pane('agent', 'agentTerminal');
    const column = new El({ 'data-roving-list': '' });
    const row = new El({ tabindex: '-1' });
    list.root.add(column.add(row));
    row.focus();
    column.visible = false;
    page.activeElement = page.body;
    focus.lost(row as unknown as Element);
    expect(page.activeElement).toBe(page.body);
    vi.advanceTimersByTime(0);
    expect(page.activeElement).toBe(list.items[0]);
  });

  it('focus leaving for nowhere with its element still there (the window blurred) stays put', () => {
    const list = pane('list', 'sidebarList');
    list.items[1]!.focus();
    page.activeElement = page.body;
    focus.lost(list.items[1] as unknown as Element);
    vi.advanceTimersByTime(0);
    expect(page.activeElement).toBe(page.body);
  });
});

describe('the pane line', () => {
  it('shows on the pane focus reached by key, not by a press, and leaves the pane focus left', () => {
    const list = pane('list', 'sidebarList');
    const agent = pane('agent', 'agentTerminal');
    focus.input('key');
    list.items[0]!.focus();
    expect(list.root.getAttribute('data-pane-focus')).toBe('keyboard');
    agent.items[0]!.focus();
    expect(list.root.getAttribute('data-pane-focus')).toBeNull();
    expect(agent.root.getAttribute('data-pane-focus')).toBe('keyboard');

    focus.input('pointer');
    expect(agent.root.getAttribute('data-pane-focus')).toBeNull();
    list.items[1]!.focus();
    expect(list.root.getAttribute('data-pane-focus')).toBeNull();
  });
});

describe('moving between panes', () => {
  /** The agent | an editor group | the list over the drawer, each shown at its box. */
  function layout() {
    const at = <P extends { root: El }>(
      p: P,
      left: number,
      top: number,
      right: number,
      bottom: number,
    ) => {
      p.root.rect = { left, top, right, bottom };
      return p;
    };
    return {
      sidebar: at(pane('appSidebar', 'appSidebar'), 0, 0, 100, 100),
      agent: at(pane('agent', 'agentTerminal'), 100, 0, 200, 100),
      editor: at(pane('editor:0', 'editor'), 200, 0, 300, 100),
      list: at(pane('list', 'sidebarList'), 300, 0, 400, 60),
      drawer: at(pane('drawer', 'shellDrawer'), 300, 60, 400, 100),
    };
  }
  const at = () => focus.pane()?.id ?? null;

  it('move goes to the shown pane that way, and is inert with none', () => {
    const { agent } = layout();
    agent.items[0]!.focus();
    expect(focus.move('right')).toBe(true);
    expect(at()).toBe('editor:0');
    expect(focus.move('up')).toBe(false);
    expect(focus.move('left')).toBe(true);
    expect(focus.move('left')).toBe(true);
    expect(at()).toBe('appSidebar');
  });

  it('a move with no pane that way is still the move’s in a terminal, and does nothing there', () => {
    const { drawer, list } = layout();
    list.items[0]!.focus();
    expect(focus.canMove('right')).toBe(false);
    drawer.items[0]!.focus();
    expect(focus.canMove('right')).toBe(true);
    expect(focus.move('right')).toBe(false);
    expect(page.activeElement).toBe(drawer.items[0]);
  });

  it('a move from inside a dialog goes nowhere, even to a pane behind it', () => {
    layout();
    const dialog = new El({ role: 'dialog' });
    const term = new El({ 'data-pane': 'attach' }).add(new El({ tabindex: '0' }));
    term.rect = { left: 150, top: 0, right: 250, bottom: 100 };
    page.body!.add(dialog.add(term));
    teardowns.push(focus.register({ id: 'attach', kind: 'agentTerminal', el: asHtml(term) }));
    term.children[0]!.focus();
    expect(focus.move('left')).toBe(false);
    expect(page.activeElement).toBe(term.children[0]);
  });

  it('move passes over a pane that can’t take focus', () => {
    const { agent, editor } = layout();
    for (const item of editor.items) item.takesFocus = false;
    agent.items[0]!.focus();
    expect(focus.move('right')).toBe(true);
    expect(at()).toBe('list');
  });

  it('the walk visits the shown panes in order, wrapping both ways, never the app sidebar', () => {
    const { agent } = layout();
    agent.items[0]!.focus();
    const visited = Array.from({ length: 4 }, () => (focus.walk(1), at()));
    expect(visited).toEqual(['editor:0', 'list', 'drawer', 'agent']);
    focus.walk(-1);
    expect(at()).toBe('drawer');
  });

  it('the walk skips a pane not shown, and starts at the first from outside the walk', () => {
    const { sidebar, editor } = layout();
    editor.root.rect = { left: 0, top: 0, right: 0, bottom: 0 };
    sidebar.items[0]!.focus();
    focus.walk(1);
    expect(at()).toBe('agent');
    focus.walk(1);
    expect(at()).toBe('list');
  });

  it('the terminal chord goes to the agent and, pressed there, back to the same row', () => {
    const { list } = layout();
    list.items[1]!.focus();
    focus.toggleTerminal();
    expect(at()).toBe('agent');
    focus.toggleTerminal();
    expect(page.activeElement).toBe(list.items[1]);
  });

  it('the terminal chord goes to the drawer while the agent isn’t shown', () => {
    const { list, agent } = layout();
    agent.root.rect = { left: 0, top: 0, right: 0, bottom: 0 };
    list.items[0]!.focus();
    focus.toggleTerminal();
    expect(at()).toBe('drawer');
  });

  it('the terminal chord goes back to the pane before the terminal, however focus got there', () => {
    const { list, editor } = layout();
    list.items[1]!.focus();
    focus.move('left');
    focus.move('left');
    expect(at()).toBe('agent');
    focus.toggleTerminal();
    expect(page.activeElement).toBe(editor.items[0]);

    list.items[1]!.focus();
    focus.walk(1);
    focus.walk(1);
    expect(at()).toBe('agent');
    focus.toggleTerminal();
    expect(page.activeElement).toBe(list.items[1]);
  });

  it('the terminal chord goes back to the task’s first editor group, else the list, when that pane has gone', () => {
    const { agent } = layout();
    const second = new El({ 'data-pane': 'editor:1' }).add(new El({ tabindex: '0' }));
    second.rect = { left: 250, top: 0, right: 300, bottom: 100 };
    page.body!.add(second);
    const drop = focus.register({ id: 'editor:1', kind: 'editor', el: asHtml(second) });
    second.children[0]!.focus();
    agent.items[0]!.focus();
    second.remove();
    drop();
    focus.toggleTerminal();
    expect(at()).toBe('editor:0');

    agent.items[0]!.focus();
    focus.get('editor:0')!.el.remove();
    focus.toggleTerminal();
    expect(at()).toBe('list');
  });
});
