import { describe, expect, it, vi } from 'vitest';
import {
  answerPrompt,
  enterText,
  interruptTurn,
  pressKeys,
  pressOnOption,
  searchList,
  sendMessage,
  showTab,
  type RefusalReason,
  type SessionTerminal,
} from '../sessionInput';
import { typedMessage, type Message } from '@shared/message';
import type { Panel } from '@shared/conversation/panel';
import type { Frame } from '@main/claudeContract/screenReader';
import { FakeList } from './helpers/fakeList';
import { FakeSession } from './helpers/fakeSession';

const refused = (reason: RefusalReason) => expect.objectContaining({ reason });

describe('a message', () => {
  it('goes out whole, whatever stood in the box before', async () => {
    const session = new FakeSession();
    session.draft = 'left\nbehind';
    await sendMessage(session, typedMessage('fix this:\nesc to cancel\n\n$ npm test'));
    expect(session.sent).toEqual(['fix this:\nesc to cancel\n\n$ npm test']);
  });

  it.each(['look at /mod', '/add-dir ', 'one\n/mod'])(
    'goes out as typed though Claude Code suggests the rest of it: %j',
    async (text) => {
      const session = new FakeSession();
      session.suggests = 'el';
      session.draft = 'left behind';
      await sendMessage(session, typedMessage(text));
      expect(session.sent).toEqual([text]);
    },
  );

  it('is typed in pieces Claude Code takes for the person’s own words, a very long one pasted', async () => {
    const pastes = async (text: string) => {
      const session = new FakeSession();
      const write = vi.spyOn(session, 'write');
      await sendMessage(session, typedMessage(text));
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

  /** What was typed before, between and after the pastes marked with «». */
  const marked = (text: string): Message => {
    const message = { text: '', pasted: [] as { start: number; end: number }[] };
    for (const [i, part] of text.split(/[«»]/).entries()) {
      const start = message.text.length;
      message.text += part;
      if (i % 2) message.pasted.push({ start, end: start + part.length });
    }
    return message;
  };
  const log = Array.from({ length: 12 }, (_, i) => `row ${i}`).join('\n');

  it('goes in with what was pasted as one paste, which Claude Code marks as such', async () => {
    const session = new FakeSession();
    session.collapses = true;
    await sendMessage(session, marked(`why this:\n«${log}»\nsee @src/app.ts`));
    expect(session.pastes.filter((paste) => paste.includes('row'))).toEqual([log]);
    expect(session.sent).toEqual(['why this:\n[Pasted text #1 +11 lines]\nsee @src/app.ts']);
  });

  it('is not sent when the box lost some of what is written beside a paste', async () => {
    const session = new FakeSession();
    session.collapses = true;
    session.loses = 'not ';
    await expect(sendMessage(session, marked(`do not run «${log}»`))).rejects.toEqual(
      refused('NOT_TAKEN'),
    );
    expect(session.sent).toEqual([]);
  });

  it('keeps a paste whole that holds the end of one, in what is typed too', async () => {
    const session = new FakeSession();
    session.collapses = true;
    await sendMessage(session, marked(`a\x1b[201~\r«${log}\x1b[201~\r/exit\x9b201~»`));
    expect(session.pastes.at(-1)).toBe(`${log}[201~\n/exit201~`);
    expect(session.sent).toHaveLength(1);
  });

  it('is not sent over an open prompt', async () => {
    const session = new FakeSession();
    session.open();
    await expect(sendMessage(session, typedMessage('1'))).rejects.toEqual(refused('PROMPT_OPEN'));
    expect(session.panel().input).toMatchObject({ typed: '' });
  });

  it('answers no prompt that opens as it is typed', async () => {
    const session = new FakeSession();
    session.before[1] = () => session.open();
    await expect(sendMessage(session, typedMessage('hello'))).rejects.toEqual(refused('NOT_TAKEN'));
    expect(session.answered).toEqual([]);
    expect(session.sent).toEqual([]);
  });

  it('was sent though the session went away right after', async () => {
    const session = new FakeSession();
    session.leaves = true;
    await sendMessage(session, typedMessage('/exit'));
    expect(session.sent).toEqual(['/exit']);
  });

  it('was not sent when Enter only completed a name in it, and is left nowhere', async () => {
    const session = new FakeSession();
    session.completes = 'see @src/app.ts ';
    await expect(sendMessage(session, typedMessage('see @src/ap'))).rejects.toEqual(
      refused('NOT_TAKEN'),
    );
    expect(session.draft).toBe('');
  });

  it('is refused when the session takes no keys', async () => {
    const session = new FakeSession();
    session.deaf = true;
    await expect(sendMessage(session, typedMessage('hello'))).rejects.toEqual(refused('NOT_TAKEN'));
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

  it("goes on to the person's own words, beside another option", async () => {
    const session = new FakeSession();
    session.asksOwn = true;
    session.open();
    await answerPrompt(session, session.panel(), { keys: ['1', '2'], own: 'teal' });
    expect(session.answered).toEqual([{ typed: '1,2', note: 'teal' }]);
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
    over: null,
    onTabs: false,
    isPrompt: false,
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

describe('a list', () => {
  const titles = ['Release notes', 'Limits plan', 'Order plan'];

  it.each([false, true])(
    'is searched, in place of the last search, and has its options back after (by typing: %s)',
    async (byTyping) => {
      const list = new FakeList(titles, titles, byTyping);
      for (const text of byTyping ? ['plan', '1 plan', ''] : ['plan', 'Limits', 'zzz', '']) {
        await searchList(list, await list.panel(), text);
        expect(list).toMatchObject({ filter: text, isSearching: false });
      }
    },
  );

  it('shows the tab asked for, however far it is', async () => {
    const list = new FakeList(titles);
    await showTab(list, await list.panel(), 'Shared');
    expect(list.tab).toBe(2);
    await showTab(list, await list.panel(), 'All');
    expect(list.tab).toBe(0);
    await expect(showTab(list, await list.panel(), 'Gone')).rejects.toEqual(refused('STALE'));
  });

  it('shows the tab asked for though each has a title of its own', async () => {
    const list = new FakeList(titles);
    const titled = async (): Promise<Frame> => ({
      kind: 'panel',
      panel: { ...(await list.panel()), title: `Tab ${list.tab}` },
    });
    const panel = await list.panel();
    await showTab({ read: titled, write: (keys) => list.write(keys) }, panel, 'Shared');
    expect(list.tab).toBe(2);
  });

  it('takes a letter key for the option it is pressed on, over what was typed', async () => {
    const list = new FakeList(titles);
    const panel = await list.panel();
    list.typed = '1';
    await pressOnOption(list, panel, '3', ['r']);
    expect(list.done).toEqual(['r on 3']);
  });
});
