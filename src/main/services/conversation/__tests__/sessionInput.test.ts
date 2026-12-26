import { describe, expect, it, vi } from 'vitest';
import {
  answerPrompt,
  enterText,
  interruptTurn,
  pressKeys,
  sendMessage,
  type RefusalReason,
  type SessionTerminal,
} from '../sessionInput';
import type { Panel } from '@shared/panel';
import type { Frame } from '@main/claudeContract/screenReader';
import { FakeSession } from './helpers/fakeSession';

const refused = (reason: RefusalReason) => expect.objectContaining({ reason });

describe('a message', () => {
  it('goes out whole, whatever stood in the box before', async () => {
    const session = new FakeSession();
    session.draft = 'left\nbehind';
    await sendMessage(session, 'fix this:\nesc to cancel\n\n$ npm test');
    expect(session.sent).toEqual(['fix this:\nesc to cancel\n\n$ npm test']);
  });

  it.each(['look at /mod', '/add-dir ', 'one\n/mod'])(
    'goes out as typed though Claude Code suggests the rest of it: %j',
    async (text) => {
      const session = new FakeSession();
      session.suggests = 'el';
      session.draft = 'left behind';
      await sendMessage(session, text);
      expect(session.sent).toEqual([text]);
    },
  );

  it('is typed in pieces Claude Code takes for the person’s own words, a very long one pasted', async () => {
    const pastes = async (text: string) => {
      const session = new FakeSession();
      const write = vi.spyOn(session, 'write');
      await sendMessage(session, text);
      expect(session.sent).toEqual([text]);
      const keys = write.mock.calls.map(([k]) => k).find((k) => k.startsWith('\x1b[200~')) ?? '';
      return keys.split('\x1b[200~').slice(1);
    };
    const said = `${'line\n'.repeat(12)}\n\n\n${'word '.repeat(400)}see @src/app.ts`;
    for (const piece of await pastes(said)) {
      expect(piece.length).toBeLessThan(800);
      expect(piece.split('\n').length - 1).toBeLessThanOrEqual(2);
      expect(piece.endsWith('\x1b[201~')).toBe(true);
    }
    expect(await pastes('line\n'.repeat(200))).toHaveLength(1);
  });

  it('is not sent over an open prompt', async () => {
    const session = new FakeSession();
    session.open();
    await expect(sendMessage(session, '1')).rejects.toEqual(refused('PROMPT_OPEN'));
    expect(session.panel().input).toMatchObject({ typed: '' });
  });

  it('answers no prompt that opens as it is typed', async () => {
    const session = new FakeSession();
    session.before[1] = () => session.open();
    await expect(sendMessage(session, 'hello')).rejects.toEqual(refused('NOT_TAKEN'));
    expect(session.answered).toEqual([]);
    expect(session.sent).toEqual([]);
  });

  it('was sent though the session went away right after', async () => {
    const session = new FakeSession();
    session.leaves = true;
    await sendMessage(session, '/exit');
    expect(session.sent).toEqual(['/exit']);
  });

  it('was not sent when Enter only completed a name in it, and is left nowhere', async () => {
    const session = new FakeSession();
    session.completes = 'see @src/app.ts ';
    await expect(sendMessage(session, 'see @src/ap')).rejects.toEqual(refused('NOT_TAKEN'));
    expect(session.draft).toBe('');
  });

  it('is refused when the session takes no keys', async () => {
    const session = new FakeSession();
    session.deaf = true;
    await expect(sendMessage(session, 'hello')).rejects.toEqual(refused('NOT_TAKEN'));
  });
});

describe('an answer', () => {
  it('picks the option, with its note', async () => {
    const session = new FakeSession();
    session.open();
    await answerPrompt(session, session.panel(), { keys: ['1'] });
    session.open();
    await answerPrompt(session, session.panel(), { keys: ['1'], note: 'use a better name' });
    expect(session.answered).toEqual([
      { typed: '1', note: null },
      { typed: '1', note: 'use a better name' },
    ]);
  });

  it('picks several, over what was typed there before', async () => {
    const session = new FakeSession();
    session.open();
    const panel = session.panel();
    session.prompt!.typed = '21';
    await answerPrompt(session, panel, { keys: ['1', '2'] });
    expect(session.answered).toEqual([{ typed: '1,2', note: null }]);
  });

  it.each([undefined, 'and a note'])(
    'was taken when a prompt that reads the same follows (note: %s)',
    async (note) => {
      const session = new FakeSession();
      session.open();
      session.following = 1;
      await answerPrompt(session, session.panel(), { keys: ['1'], note });
      expect(session.answered).toHaveLength(1);
      expect(session.panel().input).toMatchObject({ typed: '' });
    },
  );

  it('is never sent as a message when the prompt closes first', async () => {
    const session = new FakeSession();
    session.open();
    const panel = session.panel();
    session.before[1] = () => (session.prompt = null);
    await expect(answerPrompt(session, panel, { keys: ['1'] })).rejects.toEqual(
      refused('NOT_TAKEN'),
    );
    expect(session.sent).toEqual([]);
    expect(session.draft).toBe('');
  });

  it('types nothing at a prompt that is gone', async () => {
    const session = new FakeSession();
    session.open();
    const panel = session.panel();
    session.prompt = null;
    await expect(answerPrompt(session, panel, { keys: ['1'] })).rejects.toEqual(refused('STALE'));
    expect(session.draft).toBe('');
  });
});

it('submits a text line, in place of what stood on it', async () => {
  const session = new FakeSession();
  session.open();
  session.prompt!.note = 'as it was';
  await enterText(session, session.panel(), 'teal');
  expect(session.answered).toEqual([{ typed: '', note: 'teal' }]);
});

it("presses a list's keys, and none once it has closed", async () => {
  const session = new FakeSession();
  session.list = 0;
  const panel = session.panel();
  await pressKeys(session, panel, ['\x1b[B']);
  expect(session.list).toBe(1);
  session.list = null;
  await expect(pressKeys(session, panel, ['x'])).rejects.toEqual(refused('STALE'));
  expect(session.draft).toBe('');
});

describe('a prompt Dash cannot read', () => {
  const unread = (command: string, typed = ''): Panel => ({
    fidelity: 'plain',
    title: 'Permission Required: Bash command',
    from: null,
    tabs: [],
    input: { kind: 'read' },
    items: [],
    hints: [],
    announced: [],
    raw: ['Permission Required: Bash command', `> ${command}`, `Your answer: ${typed}`],
    cursor: 2,
  });
  const terminalOn = (panel: Panel) => {
    const written: string[] = [];
    const terminal: SessionTerminal = {
      read: async () => ({ kind: 'panel', panel }) as Frame,
      write: (keys) => void written.push(keys),
    };
    return { terminal, written };
  };

  it('goes on taking keys as its own line fills', async () => {
    const { terminal, written } = terminalOn(unread('ls', '1'));
    await pressKeys(terminal, unread('ls'), ['\r']);
    expect(written).toEqual(['\r']);
  });

  it('takes no key meant for the one before it, with the same title', async () => {
    const { terminal, written } = terminalOn(unread('rm -rf build'));
    await expect(pressKeys(terminal, unread('ls'), ['1'])).rejects.toEqual(refused('STALE'));
    expect(written).toEqual([]);
  });
});

it('interrupts only a turn that runs', async () => {
  const session = new FakeSession();
  const written: string[] = [];
  const terminal: SessionTerminal = {
    read: () => session.read(),
    write: (keys) => {
      written.push(keys);
      session.write(keys);
    },
  };
  await interruptTurn(terminal);
  expect(written).toEqual([]);
  session.busy = true;
  await interruptTurn(terminal);
  expect(session.busy).toBe(false);
});
