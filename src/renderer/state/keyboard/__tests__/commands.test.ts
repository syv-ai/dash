import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Teardown } from '@renderer/platform';
import { commands, type Command } from '../commands';
import { focus, type Handlers, type PaneKind } from '../focus';

const teardowns: Teardown[] = [];
afterEach(() => {
  for (const teardown of teardowns.splice(0).reverse()) teardown();
});

const register = (...list: Command[]) => teardowns.push(commands.register(list));
const command = (id: string, over: Partial<Command> = {}): Command => ({
  id,
  label: id,
  category: 'Test',
  ...over,
});
const pane = (id: string, kind: PaneKind, handlers: Handlers = {}) =>
  teardowns.push(focus.register({ id, kind, el: {} as HTMLElement, handlers: () => handlers }));

describe('commands', () => {
  it('throws on an id registered twice, and registers none of that list', () => {
    register(command('a'));
    expect(() => commands.register([command('b'), command('a')])).toThrow(/a/);
    expect(() => commands.register([command('c'), command('c')])).toThrow(/c/);
    expect(commands.all().map((c) => c.id)).toEqual(['a']);
  });

  it('keeps registration order, and a teardown takes its commands out', () => {
    register(command('a'));
    const later = commands.register([command('b'), command('c')]);
    register(command('d'));
    expect(commands.all().map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
    later();
    expect(commands.all().map((c) => c.id)).toEqual(['a', 'd']);
    expect(commands.get('b')).toBeUndefined();
  });

  it("handler prefers the pane's, then run", () => {
    const own = vi.fn();
    const run = vi.fn();
    register(command('x', { run }));
    pane('editor:0', 'editor', { x: own });
    pane('list', 'sidebarList');
    expect(commands.handler('x', 'editor:0')).toBe(own);
    expect(commands.handler('x', 'list')).toBe(run);
    expect(commands.handler('x', null)).toBe(run);
  });

  it("handler prefers the pane's, then a view's on screen (the latest), then run", () => {
    const own = vi.fn();
    const older = vi.fn();
    const view = vi.fn();
    const run = vi.fn();
    register(command('x', { run }));
    pane('editor:0', 'editor', { x: own });
    pane('list', 'sidebarList');
    teardowns.push(commands.offer(() => ({ x: older })));
    const offered = commands.offer(() => ({ x: view }));
    expect(commands.handler('x', 'editor:0')).toBe(own);
    expect(commands.handler('x', 'list')).toBe(view);
    expect(commands.handler('x', null)).toBe(view);
    offered();
    expect(commands.handler('x', null)).toBe(older);
  });

  it('a view leaving a handler undefined leaves the command to run, or inert', () => {
    register(command('v'));
    teardowns.push(commands.offer(() => ({ v: undefined })));
    expect(commands.run('v', null)).toBe(false);
  });

  it('a command without run is inert where no pane answers it', () => {
    register(command('tab.close', { panes: ['editor', 'shellDrawer'] }));
    pane('drawer', 'shellDrawer');
    expect(commands.handler('tab.close', 'drawer')).toBeNull();
    expect(commands.run('tab.close', 'drawer')).toBe(false);
  });

  it('run(id) runs it and returns true; false when enabled() is false or the pane is not in panes', () => {
    const run = vi.fn();
    let enabled = true;
    register(command('x', { run, enabled: () => enabled, panes: ['editor'] }));
    pane('editor:0', 'editor');
    pane('agent', 'agentTerminal');
    expect(commands.run('x', 'editor:0')).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(commands.run('x', 'agent')).toBe(false);
    expect(commands.run('x', null)).toBe(false);
    enabled = false;
    expect(commands.run('x', 'editor:0')).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    expect(commands.run('nope', null)).toBe(false);
  });
});
