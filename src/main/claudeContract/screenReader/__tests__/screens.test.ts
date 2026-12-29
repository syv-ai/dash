import { readdirSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { NUMBER_PROMPT } from '../grammar';
import { isDrawn, isPassing, parseScreen } from '../parseScreen';
import type { Panel, PanelItem } from '@shared/conversation/panel';
import { frameOf, panelOf, SCREENS, screenOf, SESSION } from './recorded';

// The screens `pnpm parity` recorded from Claude Code, and what the parser makes
// of each, side by side: a `.screen.txt` and its `.frame.txt` (JSON). The
// `signed-in` ones need an account, so they were written down by hand (2.1.358).
const names = readdirSync(SCREENS)
  .filter((file) => file.endsWith('.screen.txt'))
  .map((file) => file.slice(0, -'.screen.txt'.length));

const options = (panel: Panel) =>
  panel.items.filter((item): item is PanelItem & { kind: 'option' } => item.kind === 'option');

const words = (text: string) => text.match(/[\p{L}\d][\p{L}\d./+-]*/gu) ?? [];

/** The words that are Claude Code's marks: the frame holds what they say, not them. */
const MARKS = new Set(
  words(`selected current disabled unavailable opens checked not collapsed expanded y n
    Search plugins type to search more above below of tab from Text adjust Enter y/n
    for agents Side question Nothing select. Escape cancel`),
);

/** Every word in the frame but in `raw`, which holds the lines as they are. */
function heldWords(panel: Panel): Set<string> {
  const held: string[] = [];
  JSON.stringify({ ...panel, raw: undefined, cursor: undefined }, (_key, value: unknown) => {
    if (typeof value === 'string' || typeof value === 'number') held.push(...words(String(value)));
    return value;
  });
  return new Set(held);
}

describe('recorded screens', () => {
  it.each(names)('%s', async (name) => {
    await expect(`${JSON.stringify(frameOf(name), null, 2)}\n`).toMatchFileSnapshot(
      `./screens/${name}.frame.txt`,
    );
  });

  it.each(names)('%s keeps every line of the panel', (name) => {
    const frame = frameOf(name);
    if (frame.kind !== 'panel') return;
    const held = heldWords(frame.panel);
    const lost = frame.panel.raw
      .filter((line) => !NUMBER_PROMPT.test(line))
      // The number of a line in a change, which nothing shows.
      .map((line) => line.replace(/^ +\d+(?= |$)/, ''))
      .flatMap(words)
      .filter((w) => !held.has(w) && !MARKS.has(w));
    // An option's number is written with its full stop.
    expect(lost.filter((w) => !held.has(w.replace(/\.$/, '')))).toEqual([]);
  });
});

/** What is on screen below the command that opened a panel; null when none did. */
function belowCommand(name: string): string[] | null {
  const { lines } = screenOf(name);
  const at = lines.map((line) => line.startsWith('you: /')).lastIndexOf(true);
  return at < 0
    ? null
    : lines.slice(at + 1).filter((line) => line.trim() && line !== ` ${SESSION}`);
}

describe('where a panel begins', () => {
  // `/rewind` is not named above its panel, so the command there is the one before.
  const opened = names.filter((name) => belowCommand(name) && name !== 'rewind-after-command.open');

  it.each(opened)('%s: right below its command', (name) => {
    const frame = frameOf(name);
    if (frame.kind === 'panel') expect(frame.panel.raw).toEqual(belowCommand(name));
  });

  it("leaves out what the last command printed, which stands over /rewind's", () => {
    expect(panelOf('rewind-after-command.open').title).toBe('Rewind');
  });
});

describe('what an answer goes to', () => {
  it("leaves a plan's own numbered steps out of the options", () => {
    expect(options(panelOf('plan.open')).map(({ label }) => label)).toEqual([
      'Yes, and use auto mode',
      'Yes, manually approve edits',
      'No, keep planning',
    ]);
  });

  it('finds the prompt below a conversation longer than the screen', () => {
    const panel = panelOf('permission-long-chat.open');
    expect(panel.title).toBe('Permission Required: Bash command');
    expect(options(panel).map(({ key }) => key)).toEqual(['1', '2', '3', '4']);
  });

  it.each([
    ['permission-posing.open', 'Permission Required: Tool use', 'more: "the rest of it"'],
    ['plan-posing.open', 'Permission Required: Ready to code?', 'Delete the old folder.'],
  ])('%s: shows word for word what could be two prompts, from the first', (name, title, line) => {
    const { fidelity, raw } = panelOf(name);
    expect(fidelity).toBe('plain');
    expect(raw[0]).toBe(title);
    expect(raw).toContain(line);
  });

  it('names the agent that asks', () => {
    expect(panelOf('subagent.permission').from).toBe('the general-purpose agent');
  });

  it('says when a question takes several answers', () => {
    expect(panelOf('question.one').input).toMatchObject({ kind: 'number', several: false });
    expect(panelOf('question.several').input).toMatchObject({ kind: 'number', several: true });
  });

  it.each(['question-alone.open', 'question-alone-several.open'])(
    '%s: a question asked alone, without what a tool printed above it',
    (name) => {
      const { fidelity, raw, asks } = panelOf(name);
      expect(fidelity).toBe('parsed');
      expect(raw[0]).toMatch(/^Question: /);
      expect(asks).toMatchObject({
        kind: 'questions',
        ownKey: '3',
        items: [],
        steps: [{ state: 'now' }],
      });
    },
  );

  it("never takes the session's name for a title", () => {
    const titles = names
      .map(frameOf)
      .flatMap((frame) => (frame.kind === 'panel' ? [frame.panel.title] : []));
    expect(titles).not.toContain(SESSION);
  });
});

describe('what a key goes to', () => {
  it.each([
    ['sandbox.open', true],
    ['permissions.open', true],
    ['model.open', false],
  ])('%s: the tabs (%s), its options picked by number all the same', (name, onTabs) => {
    expect(panelOf(name)).toMatchObject({ onTabs, input: { kind: 'number', several: false } });
  });

  it('is the entry of a panel that opened with the cursor elsewhere', () => {
    expect(panelOf('permissions.add').input).toEqual({ kind: 'text', value: '' });
  });
});

it('tells a panel on its way from one that is there', () => {
  const passing = names.filter((name) => {
    const frame = frameOf(name);
    return frame.kind === 'panel' && isPassing(frame.panel);
  });
  expect(passing).toEqual(['signed-in.privacy-loading']);
});

it("heads a side question's view with the question it answers, not one asked before", () => {
  const lines = [
    ` ${SESSION}`,
    ...['/btw first one', '/btw second one', '/model picks the model.', 'esc to close'],
  ];
  expect(parseScreen({ lines, cursor: { x: 0, y: 4 } }, SESSION)).toMatchObject({
    panel: {
      title: '/btw second one',
      items: [{ kind: 'text', text: '/model picks the model.' }],
    },
  });
});

describe('a side chat', () => {
  const chat = (...lines: string[]) => {
    const all = ['Side chat: rivers', ...lines, 'close panel', ` ${SESSION}`, '$'];
    const frame = parseScreen({ lines: all, cols: 30, cursor: { x: 15, y: 0 } }, SESSION);
    return frame.kind === 'panel' ? frame.panel : null;
  };

  it('is one while a notice stands where its hints do', () => {
    const panel = chat('You: hi', 'Claude: Hello.', 'Side question:    ⏎', 'Copied to clipboard');
    expect(panel).toMatchObject({
      input: { kind: 'text', value: '' },
      chat: { turns: [{ question: 'hi', answer: 'Hello.' }], notice: 'Copied to clipboard' },
    });
  });

  it('has its answers whole: paragraphs apart, lines broken for the width together', () => {
    const answer = [
      'Claude: The Nile is the',
      'longest of them.',
      '',
      '- the Nile',
      '- the Amazon',
    ];
    const panel = chat('You: which?', ...answer, 'You: sure?', 'Answering…', 'Side question:    ⏎');
    expect(panel?.chat?.turns).toEqual([
      {
        question: 'which?',
        answer: 'The Nile is the longest of them.\n\n- the Nile\n- the Amazon',
      },
      { question: 'sure?', answer: null },
    ]);
  });

  it('says that an answer was stopped', () => {
    const panel = chat('You: which?', 'Stopped this answer.', 'Side question:    ⏎');
    expect(panel?.chat?.turns).toEqual([{ question: 'which?', answer: 'Stopped this answer.' }]);
  });

  it('holds a question being typed that takes more than a line', () => {
    const panel = chat('You: hi', 'Side question: which is', ' longest?  ⏎', 'esc to go back');
    expect(panel?.input).toEqual({ kind: 'text', value: 'which is longest?' });
  });
});

describe('the message box', () => {
  const box = (...draft: string[]) => {
    const lines = ['claude: hi', 'manual mode on', ` ${SESSION}`, ...draft];
    const y = lines.length - 1;
    return parseScreen({ lines, cursor: { x: lines[y]!.length, y } }, SESSION);
  };

  it.each([
    ['$\u00a0 look at /model', '$\u00a0 look at /mod'.length, 'look at /mod', 'el'],
    ['$\u00a0 /add-dir <path>', '$\u00a0 /add-dir '.length, '/add-dir ', '<path>'],
    ['$\u00a0 Try a test', 1, '', 'Try a test'],
  ])('tells the draft from what is suggested past the cursor: %s', (line, x, draft, ahead) => {
    const lines = ['claude: hi', ` ${SESSION}`, line];
    expect(parseScreen({ lines, cursor: { x, y: 2 } }, SESSION)).toMatchObject({ draft, ahead });
  });

  it.each([
    ['fix this:\nwarning: unused variable x'],
    ['why does it say\nclaude: hi'],
    ['the hint\nesc to cancel'],
    ['run these\n$ npm ci\n$ npm test'],
    ['look at\n[Pasted text #1 +11 lines]'],
    ['a\n\nb'],
    ['answer this\nQuestion: which one'],
  ])('holds the whole draft: %j', (draft) => {
    const [first = '', ...rest] = draft.split('\n');
    const frame = box(`$\u00a0 ${first}`, ...rest);
    expect(frame).toMatchObject({ kind: 'compose', mode: 'manual mode', draft, notes: [] });
  });

  it('leaves the mode it announces out of the draft', () => {
    expect(box('$', '[plan mode on]')).toMatchObject({ draft: '', notes: ['[plan mode on]'] });
  });
});

describe('screens a run rarely leaves behind', () => {
  const read = (lines: string[], row = lines.length - 1) =>
    parseScreen({ lines, cursor: { x: lines[row]!.length, y: row } }, SESSION);
  const over = (...lines: string[]) => read([...lines, 'manual mode on', ` ${SESSION}`, '$']);
  const OVER = 'Worked for 0s · done 1:00 AM';

  it.each([
    [[OVER, 'Builds', 'Loading…', '[ Stop ]', 'close panel'], 'Builds'],
    // The hint to interrupt is gone while the pane has the keyboard.
    [['claude: hi', 'and more', 'Working…', 'Tip: a tip', 'Builds', 'close panel'], 'Builds'],
    [['claude: hi', 'Queued  ·  ctrl+x ctrl+s to send now', 'Builds', 'close panel'], 'Builds'],
    [[OVER, 'Builds', 'close panel', '⚠ ci: 3 left', '⚠ other: on'], 'Builds'],
  ])("has a mod's pane from its first line: %j", (lines, first) => {
    const frame = over(...lines);
    expect(frame).toMatchObject({ pane: { lines: expect.arrayContaining(['close panel']) } });
    expect(frame.kind === 'compose' && frame.pane?.lines[0]).toBe(first);
  });

  it.each([
    [['claude: The last line is', 'close panel', 'and it closes it.', 'Working…']],
    [['claude: The last line is', 'close panel', 'Working…', 'Tip: a tip']],
    [['you: /help', 'Keys', 'close panel', 'and it closes.']],
  ])("takes no text for a mod's pane: %j", (lines) => {
    expect(over(...lines)).toMatchObject({ kind: 'compose', pane: null });
  });
  const PROMPT = [
    'Permission Required: Bash command',
    'Do you want to proceed?',
    '1. Yes',
    '2. No',
    'Select with numbers [1-2]. Then Enter to submit or Escape to cancel:',
    'esc to cancel',
  ];

  it('reads the prompt, not a message box an attach left above it', () => {
    expect(read(['manual mode on', '$  a draft', ...PROMPT]).kind).toBe('panel');
  });

  it('reads the message box, not a prompt that a tool printed above it', () => {
    const frame = read(['claude: this is how it looks', ...PROMPT, 'manual mode on', '$  2']);
    expect(frame).toMatchObject({ kind: 'compose', draft: '2' });
  });

  const plan = (...lines: string[]) =>
    read([
      'you: plan it',
      ...lines,
      '1. Yes',
      '2. No',
      'Select with numbers [1-2]. Then Enter to submit or Escape to cancel:',
      'esc to cancel',
      ` ${SESSION}`,
    ]);

  it("takes a plan's own lines for no other prompt and no end of the transcript", () => {
    const lines = ['Permission Required: Ready to code?', 'warning: this drops the table'];
    expect(plan(...lines)).toMatchObject({
      panel: { fidelity: 'parsed', title: 'Permission Required: Ready to code?' },
    });
    expect(plan(lines[0]!, 'Questions: none')).toMatchObject({
      panel: { fidelity: 'parsed', title: 'Permission Required: Ready to code?' },
    });
  });

  it.each([
    ['a plan', 'Permission Required: Ready to code?'],
    ["what Claude gives an MCP server's tool", 'Permission Required: Tool use'],
  ])('keeps every line of %s as it stands, whatever it looks like elsewhere', (_, head) => {
    const lines = [
      ...['on: push', 'Search: secrets', 'level: high, 3 of 5', 'drop  everything'],
      ...['5 more below', '> not now', ' 12 + word', '4. Yes'],
    ];
    const frame = plan(head, ...lines);
    const items = frame.kind === 'panel' ? frame.panel.items : [];
    expect(items.slice(0, -2)).toEqual(lines.map((text) => ({ kind: 'text', text })));
    expect(items.slice(-2).map(({ kind }) => kind)).toEqual(['option', 'option']);
  });

  it('calls a prompt plain when it could begin in two places', () => {
    const frame = plan(
      'Permission Required: Bash',
      'claude: that was its text',
      'Questions: which',
    );
    expect(frame).toMatchObject({ panel: { fidelity: 'plain' } });
  });

  it.each([
    ['a turn that seems to end', ['you: ok', 'Baked for 1s · done 4:21 AM']],
    ['nothing', []],
  ])('calls a prompt plain with another first line in it, after %s', (_, between) => {
    const lines = [
      'Permission Required: Tool use',
      'text:',
      ...between,
      'Permission Required: Bash command',
      '> ls',
    ];
    const plain = { panel: { fidelity: 'plain', title: 'Permission Required: Tool use' } };
    expect(plan(...lines)).toMatchObject(plain);
    // The same where the session has no name on screen.
    const nameless = ['you: call it', ...lines, ...PROMPT.slice(2)];
    expect(read(nameless)).toMatchObject(plain);
  });

  it('is not put in doubt by a question Claude wrote about in an earlier turn', () => {
    const frame = plan(
      'claude: as follows',
      'Questions: none',
      'Baked for 1s · done 4:21 AM',
      'you: go on',
      'Permission Required: Bash command',
    );
    expect(frame).toMatchObject({
      panel: { fidelity: 'parsed', title: 'Permission Required: Bash command' },
    });
  });

  it('calls a prompt plain when its first line is not known and a tool printed above it', () => {
    const frame = plan('tool: Bash (cat a.json)', '{', '}', 'New kind of prompt: which');
    expect(frame).toMatchObject({ panel: { fidelity: 'plain' } });
  });

  it('keeps the effort line out of a draft in shell mode', () => {
    const lines = ['claude: hi', '! for shell mode', 'effort: medium · /effort', 'ls'];
    expect(read(lines)).toMatchObject({ shell: true, draft: 'ls' });
  });

  it('says that a prompt is coming while it cannot be answered', () => {
    const lines = ['tool: Bash (ls)', 'Waiting for permission…', 'manual mode on', '$'];
    expect(read(lines)).toMatchObject({ kind: 'compose', promptComing: true });
  });

  it('calls a panel plain when nothing says how to answer it', () => {
    const frame = read(['you: /new-thing', 'A new thing', 'Pick with the mouse']);
    expect(frame).toMatchObject({ panel: { fidelity: 'plain', raw: expect.any(Array) } });
  });

  it('calls a prompt plain when it lacks one of the options it asks for', () => {
    const frame = read(PROMPT.filter((line) => line !== '1. Yes'));
    expect(frame).toMatchObject({ panel: { fidelity: 'plain' } });
  });
});

it('what a session writes as it ends is no draft', () => {
  const lines = [
    'claude: hi',
    'manual mode on',
    ` ${SESSION}`,
    '$',
    '',
    'Resume this session with:',
    'claude --resume 0a1b2c3d',
  ];
  const frame = parseScreen({ lines, cursor: { x: 0, y: 6 } }, SESSION);
  expect(frame.kind === 'compose' && frame.draft.trim()).toBe('');
});

it('a session is drawn once more than the attach itself shows', () => {
  const attaching = ['', '  Attaching…', '[Screen Reader Mode: on, from settings]'];
  const drawn = (lines: string[]) => isDrawn({ lines, cursor: { x: 0, y: 0 } }, SESSION);
  expect(drawn([])).toBe(false);
  expect(drawn(attaching)).toBe(false);
  expect(drawn([...attaching, '^[[I^[[O'])).toBe(false);
  expect(drawn(['Starting background service…', 'Waking session 0a1b2c3d…'])).toBe(false);
  expect(drawn([...attaching, '$'])).toBe(true);
  // The look it had in the terminal, before it restarted; or a tool's output that holds one.
  const old = ['⏺ Hi.', '─'.repeat(40), '❯ '];
  expect(drawn(old)).toBe(false);
  expect(drawn([...old, 'manual mode on', ` ${SESSION}`, '$'])).toBe(true);
});
