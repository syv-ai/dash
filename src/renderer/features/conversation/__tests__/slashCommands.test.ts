import { describe, it, expect } from 'vitest';
import type { SlashCommand } from '@shared/slashCommands';
import { SLASH, slashCommandAt } from '../slashCommands';

const cmd = (name: string): SlashCommand => ({ name, description: '', source: 'project' });

describe('slashCommandAt', () => {
  it('finds a / that opens the prompt, after leading space too', () => {
    expect(slashCommandAt('/rev', 4)).toEqual({ start: 0, query: 'rev' });
    expect(slashCommandAt('\n  /', 4)).toEqual({ start: 3, query: '' });
  });

  it('finds one stacked after other leading commands', () => {
    expect(slashCommandAt('/write-tests /fix', 17)).toEqual({ start: 13, query: 'fix' });
  });

  it('ignores a / after prose, where Claude Code would not run it', () => {
    expect(slashCommandAt('Please /review', 14)).toBeNull();
    expect(slashCommandAt('see src/x', 9)).toBeNull();
    expect(slashCommandAt('/fix-issue 12 /x', 16)).toBeNull();
  });

  it('reads plugin names with a colon', () => {
    expect(slashCommandAt('/tools:dep', 10)).toEqual({ start: 0, query: 'tools:dep' });
  });
});

describe('SLASH', () => {
  it('lists the commands matching the query by name, prefix matches first', () => {
    const all = ['tools:deploy', 'deploy', 'review'].map(cmd);
    expect(SLASH.filter(all, 'dep').map(SLASH.value)).toEqual(['deploy', 'tools:deploy']);
  });

  it('finds one by a word within its name, or another name, whatever parts the words', () => {
    const all = [
      cmd('add-dir'),
      cmd('padding'),
      { ...cmd('usage'), aliases: ['cost'] },
      cmd('code-review'),
    ];
    const found = (query: string) => SLASH.filter(all, query).map(SLASH.value);
    expect(found('dir')).toEqual(['add-dir']);
    expect(found('adddir')).toEqual(['add-dir']);
    expect(found('co')).toEqual(['code-review', 'usage']);
    expect(found('nosuch')).toEqual([]);
    expect(SLASH.filter([cmd('ship'), cmd('ship-it')], 'ship-').map(SLASH.value)).toEqual([
      'ship-it',
      'ship',
    ]);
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
