import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Teardown } from '@renderer/platform';
import type { PaneOptions } from '@renderer/state/keyboard';
import type { EditorLayout } from '../tabs/editorLayout';
import type { TabCloser } from '../closeTabs';

/*
 * Close tab in an editor group: the group's pane answers it by closing its
 * active tab, through the same close as the tab's ✕ (unsaved edits ask first,
 * the last tab closes the editor).
 */

const h = vi.hoisted(() => ({ dirty: new Set<string>(), confirm: vi.fn() }));
vi.mock('../models', () => ({
  isDirty: (uri: string) => h.dirty.has(uri),
  workingUri: (p: string) => p,
}));
vi.mock('@renderer/platform', async (actual) => ({
  ...(await actual<typeof import('@renderer/platform')>()),
  confirm: h.confirm,
}));

const { commands, focus, paneCommands, TAB_CLOSE, TAB_NEXT, TAB_PREV } =
  await import('@renderer/state/keyboard');
const { editorGroupPane } = await import('../groupPane');
const { focusTargetExtension } = await import('../binding/extensions/focusTarget');
const { groupHolder } = await import('../paneIds');

const teardowns: Teardown[] = [];
beforeEach(() => {
  teardowns.push(commands.register(paneCommands));
});
afterEach(() => {
  for (const teardown of teardowns.splice(0).reverse()) teardown();
  h.dirty.clear();
  h.confirm.mockReset();
});

/** Registers `options` as `usePane` does on mount. */
const mount = (options: PaneOptions) =>
  teardowns.push(
    focus.register({ ...options, el: {} as HTMLElement, handlers: () => options.handlers ?? {} }),
  );

const workspace = (...groups: string[][]) => {
  const layout = {
    groups: groups.map((tabs) => ({ tabs, active: tabs.at(-1) ?? null, preview: null })),
    focused: 0,
  } as unknown as EditorLayout;
  return {
    layout,
    cwd: '/wt',
    tabsKey: 't1',
    closeTabs: vi.fn(),
    activateTab: vi.fn(),
  } satisfies TabCloser & { tabsKey: string; activateTab: unknown };
};

describe('an editor group pane', () => {
  it('closes its active tab on Close tab', () => {
    const ws = workspace(['a.ts', 'b.ts']);
    mount(editorGroupPane(ws, 0));
    expect(commands.run(TAB_CLOSE, 'editor:0')).toBe(true);
    expect(ws.closeTabs).toHaveBeenCalledWith(0, ['b.ts']);
  });

  it('closes the active tab of its own group, not the other', () => {
    const ws = workspace(['a.ts'], ['b.ts', 'c.ts']);
    mount(editorGroupPane(ws, 0));
    mount(editorGroupPane(ws, 1));
    commands.run(TAB_CLOSE, 'editor:1');
    expect(ws.closeTabs).toHaveBeenCalledWith(1, ['c.ts']);
  });

  it('asks before dropping unsaved edits, and keeps the tab on Cancel', async () => {
    const ws = workspace(['a.ts']);
    h.dirty.add('/wt/a.ts');
    h.confirm.mockResolvedValue(false);
    const onEmpty = vi.fn();
    mount(editorGroupPane(ws, 0, onEmpty));
    commands.run(TAB_CLOSE, 'editor:0');
    await vi.waitFor(() => expect(h.confirm).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(ws.closeTabs).not.toHaveBeenCalled();
    expect(onEmpty).not.toHaveBeenCalled();
  });

  it('closing the last tab closes the editor', async () => {
    const ws = workspace(['a.ts']);
    const onEmpty = vi.fn();
    mount(editorGroupPane(ws, 0, onEmpty));
    commands.run(TAB_CLOSE, 'editor:0');
    await vi.waitFor(() => expect(onEmpty).toHaveBeenCalledOnce());
    expect(ws.closeTabs).toHaveBeenCalledWith(0, ['a.ts']);
  });

  it('with no tab open leaves Close tab inert', () => {
    mount(editorGroupPane(workspace([]), 0));
    expect(commands.handler(TAB_CLOSE, 'editor:0')).toBeNull();
  });

  it('steps along its tabs, wrapping both ways', () => {
    const ws = workspace(['a.ts', 'b.ts', 'c.ts']);
    mount(editorGroupPane(ws, 0));
    commands.run(TAB_NEXT, 'editor:0');
    commands.run(TAB_PREV, 'editor:0');
    expect(ws.activateTab.mock.calls).toEqual([
      [0, 'a.ts'],
      [0, 'b.ts'],
    ]);
  });

  it('with one tab leaves the steps inert', () => {
    mount(editorGroupPane(workspace(['a.ts']), 0));
    expect(commands.handler(TAB_NEXT, 'editor:0')).toBeNull();
  });

  it('focuses its file’s editor, and has nothing to focus while that editor isn’t mounted', () => {
    const ws = workspace(['a.ts']);
    const own = editorGroupPane(ws, 0).focus!;
    expect(own()).toBe(false);
    const modified = { focus: vi.fn() };
    const mounted = focusTargetExtension().attach({ modified } as never, {
      holder: groupHolder('t1', 0),
      previewing: false,
      cover: { current: null },
    });
    expect(own()).toBe(true);
    expect(modified.focus).toHaveBeenCalledOnce();
    mounted.dispose?.();
  });

  it('with no file open leaves focus to the pane’s default', () => {
    expect(editorGroupPane(workspace([]), 0).focus!()).toBeUndefined();
  });
});
