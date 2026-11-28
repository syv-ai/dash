import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCommands } from '../commands';

type Commands = { open: [path: string]; close: [] };

afterEach(() => vi.restoreAllMocks());

describe('createCommands', () => {
  it('runs the latest registration with its arguments; an old unregister leaves it be', () => {
    const commands = createCommands<Commands>();
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = commands.register('open', { run: first });
    commands.register('open', { run: second });
    offFirst();
    commands.run('open', '/a');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith('/a');
  });

  it('reports whether a command is registered and enabled', () => {
    const commands = createCommands<Commands>();
    expect(commands.enabled('close')).toBe(false);
    let on = false;
    const off = commands.register('close', { run: vi.fn(), enabled: () => on });
    expect(commands.enabled('close')).toBe(false);
    on = true;
    expect(commands.enabled('close')).toBe(true);
    off();
    expect(commands.enabled('close')).toBe(false);
  });

  it('says so in a dev build when it runs an id nothing registered', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    createCommands<Commands>().run('close');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('close'));
  });
});
