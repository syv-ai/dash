import { describe, it, expect } from 'vitest';
import type { SlashCommand } from '@shared/slashCommands';
import { SLASH, slashCommandAt } from '../slashCommands';

const cmd = (name: string): SlashCommand => ({ name, description: '', source: 'project' });

describe('slashCommandAt', () => {
  it('finds a / that opens the prompt, after leading space too', () => {
    expect(slashCommandAt('/rev', 4)).toEqual({ start: 0, query: 'rev' });
    expect(slashCommandAt('\n  /r', 5)).toEqual({ start: 3, query: 'r' });
  });

  it('finds one further on once a letter is typed, but no path', () => {
    expect(slashCommandAt('/write-tests /fix', 17)).toEqual({ start: 13, query: 'fix' });
    expect(slashCommandAt('Please /review', 14)).toEqual({ start: 7, query: 'review' });
    expect(slashCommandAt('Please /', 8)).toBeNull();
    expect(slashCommandAt('see src/x', 9)).toBeNull();
    expect(slashCommandAt('/tmp/x', 6)).toBeNull();
  });

  it('reads plugin names with a colon', () => {
    expect(slashCommandAt('/tools:dep', 10)).toEqual({ start: 0, query: 'tools:dep' });
  });
});

describe('SLASH', () => {
  it('lists the commands matching the query by name, prefix matches first', () => {
    const all = ['tools:deploy', 'deploy', 'review'].map(cmd);
    expect(SLASH.filter(all, 'dep', 0).map(SLASH.value)).toEqual(['deploy', 'tools:deploy']);
  });

  it('finds one by a word within its name, or another name, whatever parts the words', () => {
    const all = [
      cmd('add-dir'),
      cmd('padding'),
      { ...cmd('usage'), aliases: ['cost'] },
      cmd('code-review'),
    ];
    const found = (query: string) => SLASH.filter(all, query, 0).map(SLASH.value);
    expect(found('dir')).toEqual(['add-dir']);
    expect(found('adddir')).toEqual(['add-dir']);
    expect(found('add')).toEqual(['add-dir', 'padding']);
    expect(found('co')).toEqual(['code-review', 'usage']);
    expect(found('nosuch')).toEqual([]);
    expect(SLASH.filter([cmd('ship'), cmd('ship-it')], 'ship-', 0).map(SLASH.value)).toEqual([
      'ship-it',
      'ship',
    ]);
  });

  it('puts the one that goes by the whole word first, by another name too', () => {
    const all = [cmd('reload-plugins'), { ...cmd('plugin'), aliases: ['plugins'] }];
    expect(SLASH.filter(all, 'plugins', 0).map(SLASH.value)).toEqual(['plugin', 'reload-plugins']);
  });

  it('lists what the letters or the description find too, but has only a name ready for Enter', () => {
    const model = { ...cmd('model'), description: 'Switch the AI' };
    const ready = (query: string, start = 0) =>
      SLASH.filter([model], query, start).map((found) => SLASH.leads!(found, { start, query }));
    expect(ready('mo')).toEqual([true]);
    expect(ready('odel')).toEqual([false]);
    expect(ready('switch')).toEqual([false]);
    expect(ready('witch')).toEqual([]);
    expect(ready('mo', 7)).toEqual([false]);
    expect(ready('odel', 7)).toEqual([]);
  });

  it('replaces the whole name the caret is in, plugin colon included, with /name and a space', () => {
    const text = '/to:dep 12';
    const at = slashCommandAt(text, 3)!;
    expect(SLASH.insert(text, at, 3, 'tools:deploy')).toEqual({
      text: '/tools:deploy 12',
      caret: 14,
    });
  });
});
