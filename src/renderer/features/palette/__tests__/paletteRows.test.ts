import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Teardown } from '@renderer/platform';
import { commands, focus, paneCommands, type Command } from '@renderer/state/keyboard';
import { useSettings } from '@renderer/state/settings';
import { settingsCommands } from '@renderer/features/settings';
import { commandRows, matchKeywords, paletteMode, runChosen } from '../paletteRows';

/*
 * The box's three modes, its command rows as `>` lists them for the pane it
 * was opened from, and a chosen command's run after the box has closed.
 */

vi.mock('@renderer/lib/os', () => ({ os: 'darwin' }));

const teardowns: Teardown[] = [];
afterEach(() => {
  for (const teardown of teardowns.splice(0).reverse()) teardown();
});
const register = (...list: Command[]) => teardowns.push(commands.register(list));
const command = (id: string, over: Partial<Command> = {}): Command => ({
  id,
  label: id,
  category: 'Test',
  run: () => {},
  ...over,
});

describe('the mode', () => {
  it('is commands after a leading >, whatever the box opened in', () => {
    expect(paletteMode('tasks', '>sett')).toBe('commands');
    expect(paletteMode('files', '>')).toBe('commands');
  });

  it('goes back to tasks when the > is deleted, and stays files in file mode', () => {
    expect(paletteMode('commands', 'sett')).toBe('tasks');
    expect(paletteMode('files', 'read')).toBe('files');
  });
});

describe('the match', () => {
  it('finds a Settings page by what is on it', () => {
    register(...settingsCommands);
    const found = (text: string) =>
      commandRows(commands.all(), null)
        .filter((row) => matchKeywords(row.id, text, row.keywords))
        .map((row) => row.label);
    expect(found('>limits')).toEqual(['Settings: Usage']);
    expect(found('>accounts')).toEqual(['Settings: Accounts', 'Settings: Usage']);
  });

  it('plain text still finds a task by its project name', () => {
    expect(matchKeywords('task-id', 'dash', ['fix login', 'Dash'])).toBe(1);
    expect(matchKeywords('task-id', 'task-id', ['fix login', 'Dash'])).toBe(0);
  });

  it('reads past the > in command mode', () => {
    expect(matchKeywords('cmd', '> hist', ['Show History', 'Views'])).toBe(1);
  });
});

describe('the command rows', () => {
  it('> lists a command with its chord’s keycaps, and one without a chord with none', () => {
    useSettings.setState({ keybindings: {} });
    register(
      command('view.history', { keys: { darwin: ['Meta+Shift+h'], other: ['Ctrl+Shift+h'] } }),
      command('task.settings'),
    );
    expect(commandRows(commands.all(), null)).toEqual([
      expect.objectContaining({ id: 'view.history', category: 'Test', keys: ['⌘', '⇧', 'H'] }),
      expect.objectContaining({ id: 'task.settings', category: 'Test', keys: null }),
    ]);
  });

  it('leaves out a command inert in the pane it was opened from: tab.close from the agent terminal', () => {
    register(...paneCommands.filter((c) => c.id === 'tab.close'));
    teardowns.push(
      focus.register({
        id: 'editor:0',
        kind: 'editor',
        el: {} as HTMLElement,
        handlers: () => ({ 'tab.close': () => {} }),
      }),
      focus.register({ id: 'agent', kind: 'agentTerminal', el: {} as HTMLElement }),
    );
    const ids = (from: string) => commandRows(commands.all(), from).map((r) => r.id);
    expect(ids('editor:0')).toContain('tab.close');
    expect(ids('agent')).not.toContain('tab.close');
  });

  it('never lists a listed: false command, or the box’s own', () => {
    register(command('task.jump.1', { listed: false }), command('palette.files'), command('a'));
    expect(commandRows(commands.all(), null).map((r) => r.id)).toEqual(['a']);
  });
});

describe('choosing a command', () => {
  it('runs it once, after the box has given focus back, in the pane it was opened from', () => {
    const ran = vi.fn();
    register(command('view.history', { run: undefined, panes: ['editor'] }));
    teardowns.push(
      focus.register({
        id: 'editor:0',
        kind: 'editor',
        el: {} as HTMLElement,
        handlers: () => ({ 'view.history': ran }),
      }),
    );
    let then: (() => void) | null = null;
    runChosen('view.history', 'editor:0', (after) => (then = after));
    expect(ran).not.toHaveBeenCalled();
    then!();
    expect(ran).toHaveBeenCalledOnce();
  });
});
