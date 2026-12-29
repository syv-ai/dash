// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnswerOutcome, Dock } from '@shared/conversation/dock';
import type { AskedLeave, Panel, PanelItem } from '@shared/conversation/panel';
import { ClipboardWriteProvider } from '@renderer/ui/blocks';

/* What Claude Code asks, as controls: what each sends, and that none answers by accident. */

const actOn = vi.hoisted(() =>
  vi.fn((_taskId: string, _rev: number, _action: unknown) => Promise.resolve(true)),
);
const openCopied = vi.hoisted(() => vi.fn(() => Promise.resolve(true)));
vi.mock('../dockStore', async (actual) => ({
  ...(await actual<typeof import('../dockStore')>()),
  actOn,
  openCopied,
}));

const { PanelView } = await import('../PanelView');
const { conversation } = await import('../store');
const { followPanel } = await import('../panelDraftStore');
const { focusDock } = await import('../dockFocus');
const { useRuntime } = await import('@renderer/state/runtime');
const { useUi } = await import('@renderer/state/ui');

const NO_PANEL: Dock = {
  ...{ kind: 'compose', busy: false, queued: false, mode: null, promptComing: false, pane: null },
  ...{ draft: '', pasted: [] },
};
const option = (key: string, label: string): PanelItem => ({
  kind: 'option',
  key,
  label,
  description: null,
  detail: null,
  selected: false,
  disabled: false,
  opens: false,
});
const leave = (to: AskedLeave['to'], asked: Partial<AskedLeave> = {}): AskedLeave => ({
  kind: 'leave',
  to,
  question: null,
  file: null,
  about: null,
  command: null,
  plan: null,
  items: [],
  ...asked,
});
const permission: Panel = {
  fidelity: 'parsed',
  title: 'Permission Required: Bash command',
  from: null,
  tabs: [],
  over: null,
  onTabs: false,
  isPrompt: true,
  input: { kind: 'number', min: 1, max: 2, several: false, typed: '' },
  items: [
    { kind: 'quote', text: 'Run the tests' },
    { kind: 'quote', text: 'npm test' },
    { kind: 'text', text: 'Do you want to proceed?' },
    option('1', 'Yes'),
    option('2', 'No'),
  ],
  hints: [
    { chord: 'tab', action: 'amend', does: 'note' },
    { chord: 'esc', action: 'cancel' },
  ],
  announced: [],
  raw: ['Permission Required: Bash command', '> npm test'],
  cursor: null,
};

const view = (panel: Panel, outcome: AnswerOutcome | null = null) => (
  <ClipboardWriteProvider value={() => Promise.resolve()}>
    <PanelView taskId="t1" rev={4} panel={panel} outcome={outcome} />
  </ClipboardWriteProvider>
);
const show = (panel: Panel) => render(view(panel));
/** Past the wait for keys still being typed. */
const settle = (ms = 600) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const isOff = (name: RegExp) =>
  button(name).disabled || button(name).getAttribute('aria-disabled') === 'true';
const press = (name: RegExp) => act(async () => void fireEvent.click(button(name)));

beforeEach(() => {
  vi.useFakeTimers();
  conversation.set('t1', null);
  followPanel('t1', NO_PANEL);
  actOn.mockClear();
  openCopied.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a panel that opened while the person typed', () => {
  it('takes no answer until the keys have stopped', async () => {
    show(permission);
    await settle(500);
    fireEvent.keyDown(window, { key: '1' });
    await settle(500);
    expect(isOff(/Yes/)).toBe(true);
    await settle(100);
    expect(isOff(/Yes/)).toBe(false);
  });
});

const shownCode = () => document.querySelector('pre')?.textContent;
const asking = (asks: Panel['asks']): Panel => ({ ...permission, asks });
const text = (words: string): PanelItem => ({ kind: 'text', text: words });

describe('a prompt for a permission', () => {
  const lines = [
    'npm test',
    'rm -rf "$out"',
    "A variable in this command can't be checked before it runs",
  ];
  const prompt = asking(leave('run', { command: lines }));
  const recorded = (...calls: { command: string; hasEnded: boolean }[]) =>
    conversation.set('t1', {
      sessionId: 's1',
      start: 0,
      end: 9,
      entries: calls.map(({ command, hasEnded }, i) => ({
        id: `${i}`,
        parent: null,
        message: null,
        at: null,
        copiedFrom: null,
        blocks: [
          {
            kind: 'tool',
            callId: `${i}`,
            name: 'Bash',
            input: { title: '', command: { text: command, cut: 0 }, text: { text: '', cut: 0 } },
          },
          ...(hasEnded
            ? [
                {
                  kind: 'result' as const,
                  callId: `${i}`,
                  outcome: 'done' as const,
                  output: { text: '', cut: 0 },
                  patches: [],
                  taskId: null,
                },
              ]
            : []),
        ],
      })),
    });

  it('tells the command from what Claude Code says of it, by the call that waits', async () => {
    recorded({ command: 'npm test\nrm -rf "$out"', hasEnded: false });
    show(prompt);
    await settle();
    expect(shownCode()).toBe('npm test\nrm -rf "$out"');
    expect(
      screen.getByText("A variable in this command can't be checked before it runs").tagName,
    ).toBe('P');
  });

  it('shows every line as the command while that call is not known', async () => {
    recorded({ command: 'npm test', hasEnded: true });
    show(prompt);
    await settle();
    expect(shownCode()).toBe(lines.join('\n'));
  });

  it('takes no line of the command for its reason', async () => {
    recorded({ command: 'cd app\nnpm test', hasEnded: false });
    show(asking(leave('run', { about: 'cd app', command: ['npm test'] })));
    await settle();
    expect(shownCode()).toBe('cd app\nnpm test');
    expect(screen.queryByText('cd app')).toBeNull();
  });

  it('asks about a file by its name, over the change itself', async () => {
    show(
      asking(
        leave('edit', {
          file: 'a.txt',
          about: 'src/a.txt',
          items: [{ kind: 'diff', lines: ['-hello', '+bye'] }],
        }),
      ),
    );
    await settle();
    expect(screen.getByRole('heading').textContent).toBe('Edit a.txt?');
    expect(screen.getByText('src/a.txt')).toBeTruthy();
    expect(shownCode()).toBe('-hello+bye');
  });

  it('reads a plan as it was written', async () => {
    const plan = '# Replay\n1. Park\n2. Route';
    show(asking(leave('plan', { question: 'Ready to code?', plan })));
    await settle();
    expect(screen.getByRole('heading', { name: 'Replay' })).toBeTruthy();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Park',
      'Route',
    ]);
  });

  it('keeps all that one of an unknown kind says', async () => {
    const items = [text('gadget(3)'), text('Do you want to proceed?')];
    show(asking(leave('other', { question: 'Use a gadget', items })));
    await settle();
    expect(screen.getByRole('heading').textContent).toBe('Use a gadget');
    expect(screen.getByText(/gadget\(3\)\s+Do you want to proceed\?/)).toBeTruthy();
  });

  it('shows the whole of a command, however long', async () => {
    const command = Array.from({ length: 3000 }, (_, i) => `echo ${i}`);
    show(asking(leave('run', { command })));
    await settle();
    expect(shownCode()).toBe(command.join('\n'));
  });

  describe('with more of it than there is room for', () => {
    const LINE = 20;
    const asked = () =>
      screen.getByRole('region', { name: /^What (is asked for|Claude Code shows)$/ });
    const panelShown = () => asked().closest('section')!;
    /** Lays it out: what scrolls has `room` lines of a command of 30, of which the panel shows the first `shown`. */
    const layOut = ({ room, shown = room }: { room: number; shown?: number }) => {
      document.querySelector('pre')!.style.lineHeight = `${LINE}px`;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        if (this === panelShown()) return new DOMRect(0, 0, 100, shown * LINE);
        if (this === asked()) return new DOMRect(0, 0, 100, room * LINE);
        return new DOMRect(0, -asked().scrollTop, 100, 30 * LINE);
      });
    };
    const scroll = (el: Element, top: number) =>
      act(async () => {
        el.scrollTop = top;
        fireEvent.scroll(el, { bubbles: false });
      });
    afterEach(() => vi.restoreAllMocks());

    it('says how many of its lines are out of sight, as it scrolls too', async () => {
      show(asking(leave('run', { command: ['npm test'] })));
      layOut({ room: 18 });
      await scroll(asked(), 0);
      const note = screen.getByText('12 more lines below');
      expect(asked().getAttribute('aria-describedby')).toBe(note.id);
      expect(asked().tabIndex).toBe(0);
      await scroll(asked(), 5 * LINE);
      screen.getByText('5 lines above, 7 more lines below');
      await scroll(asked(), 12 * LINE);
      screen.getByText('12 lines above');
    });

    it('counts what the panel around it cuts off', async () => {
      show(asking(leave('run', { command: ['npm test'] })));
      layOut({ room: 30, shown: 10 });
      await scroll(panelShown(), 0);
      screen.getByText('20 more lines below');
    });

    it('says so of a prompt shown word for word too', async () => {
      show({ ...permission, fidelity: 'plain' });
      layOut({ room: 18 });
      await scroll(asked(), 0);
      screen.getByText('12 more lines below');
    });

    it('says nothing where all of it shows', async () => {
      show(asking(leave('run', { command: ['npm test'] })));
      layOut({ room: 30 });
      await scroll(asked(), 0);
      expect(screen.queryByText(/lines? (above|below)/)).toBeNull();
    });
  });
});

describe("Claude's questions", () => {
  const steps = () =>
    screen
      .queryAllByRole('listitem')
      .map((step) => step.textContent + (step.getAttribute('aria-current') ?? ''));

  it('are asked one at a time, with what is answered and what is to come', async () => {
    show({
      ...permission,
      asks: {
        kind: 'questions',
        steps: [
          { name: 'Colour', state: 'answered' },
          { name: 'Sizes', state: 'now' },
          { name: 'Name', state: 'next' },
        ],
        isReview: false,
        ownKey: null,
        question: 'Which sizes?',
        items: [],
      },
    });
    await settle();
    expect(screen.getByRole('heading').textContent).toBe('Which sizes?');
    expect(steps()).toEqual(['Colour, answered', 'Sizesstep', 'Name, to come']);
  });

  describe('with answers to choose from', () => {
    const ask = async (several: boolean) => {
      show({
        ...permission,
        input: { kind: 'number', min: 1, max: 3, several, typed: '' },
        items: [option('1', 'Red'), option('2', 'Blue'), option('3', 'Other')],
        asks: {
          kind: 'questions',
          steps: [{ name: 'Colour', state: 'now' }],
          isReview: false,
          ownKey: '3',
          question: 'Which colour?',
          items: [],
        },
      });
      await settle();
      expect(screen.getByRole('group', { name: 'Which colour?' })).toBeTruthy();
      const role = several ? 'checkbox' : 'radio';
      return screen.getAllByRole<HTMLInputElement>(role);
    };
    const next = () => fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const sent = () => actOn.mock.calls.map(([, , action]) => action);

    it('sends one as it is pressed, by its number, or with Enter', async () => {
      const [red, blue] = await ask(false);
      fireEvent.click(blue!, { detail: 1 });
      await settle();
      fireEvent.keyDown(red!, { key: '1' });
      await settle();
      red!.focus();
      fireEvent.keyDown(red!, { key: 'Enter' });
      expect(sent()).toEqual([
        { do: 'pick', keys: ['2'] },
        { do: 'pick', keys: ['1'] },
        { do: 'pick', keys: ['1'] },
      ]);
    });

    it('only chooses as the arrows go through them', async () => {
      const [, blue] = await ask(false);
      // What the browser does for an arrow key: a click that counts no press.
      fireEvent.click(blue!, { detail: 0 });
      expect(blue!.checked).toBe(true);
      expect(sent()).toEqual([]);
      next();
      expect(sent()).toEqual([{ do: 'pick', keys: ['2'] }]);
    });

    it('sends several together, in their order', async () => {
      const [red, blue] = await ask(true);
      fireEvent.click(blue!, { detail: 1 });
      fireEvent.keyDown(blue!, { key: '1' });
      expect([red!.checked, blue!.checked]).toEqual([true, true]);
      expect(sent()).toEqual([]);
      next();
      expect(sent()).toEqual([{ do: 'pick', keys: ['1', '2'] }]);
    });

    const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Other' });

    it("sends one in the person's own words, written in its row", async () => {
      const [red, , other] = await ask(false);
      fireEvent.keyDown(red!, { key: '3' });
      expect(document.activeElement).toBe(field());
      expect(other!.checked).toBe(true);
      fireEvent.keyDown(field(), { key: 'Enter' });
      expect(sent()).toEqual([]);
      fireEvent.change(field(), { target: { value: '2 teals' } });
      // In the field a number is text, no other answer.
      fireEvent.keyDown(field(), { key: '2' });
      expect(sent()).toEqual([]);
      fireEvent.keyDown(field(), { key: 'Enter' });
      expect(sent()).toEqual([{ do: 'pick', keys: ['3'], own: '2 teals' }]);
    });

    it('leaves the words out when another answer is picked after all', async () => {
      const [, blue] = await ask(false);
      fireEvent.change(field(), { target: { value: 'teal' } });
      fireEvent.click(blue!, { detail: 1 });
      expect(sent()).toEqual([{ do: 'pick', keys: ['2'] }]);
    });

    it('ticks the own words as they are written, beside others', async () => {
      const [red, , other] = await ask(true);
      fireEvent.click(red!, { detail: 1 });
      fireEvent.change(field(), { target: { value: 'teal' } });
      expect(other!.checked).toBe(true);
      next();
      expect(sent()).toEqual([{ do: 'pick', keys: ['1', '3'], own: 'teal' }]);
      fireEvent.change(field(), { target: { value: '' } });
      expect(other!.checked).toBe(false);
    });

    it('goes back from the field to the list with Escape, and up', async () => {
      const [, blue, other] = await ask(false);
      field().focus();
      fireEvent.keyDown(field(), { key: 'Escape' });
      expect(document.activeElement).toBe(other);
      field().focus();
      fireEvent.keyDown(field(), { key: 'ArrowUp' });
      expect(document.activeElement).toBe(blue);
      expect(sent()).toEqual([]);
    });
  });

  it('show no steps where there is one, over the field for an answer', async () => {
    show({
      ...permission,
      input: { kind: 'text', value: '' },
      asks: {
        kind: 'questions',
        steps: [{ name: 'Colour', state: 'now' }],
        isReview: false,
        ownKey: null,
        question: 'Which colour?',
        items: [],
      },
    });
    await settle();
    expect(screen.getByRole('heading').textContent).toBe('Which colour?');
    expect(steps()).toEqual([]);
  });

  it('show the answers before they are sent', async () => {
    show({
      ...permission,
      input: { kind: 'confirm', typed: '' },
      items: [option('y', 'Submit answers')],
      asks: {
        kind: 'questions',
        steps: [
          { name: 'Colour', state: 'answered' },
          { name: 'Sizes', state: 'answered' },
        ],
        isReview: true,
        ownKey: null,
        question: null,
        items: [text('Colour: teal'), text('Sizes: Small')],
      },
    });
    await settle();
    expect(screen.getByRole('heading').textContent).toBe('Send these answers?');
    expect(screen.getAllByRole('term').map((name) => name.textContent)).toEqual([
      'Colour',
      'Sizes',
    ]);
  });
});

describe('a prompt with options', () => {
  it('shows what it is about, and sends the option with its note', async () => {
    show(asking(leave('run', { about: 'Run the tests', command: ['npm test'] })));
    await settle();
    expect(screen.getByRole('heading').textContent).toBe('Run this command?');
    expect(screen.getByText('Run the tests')).toBeTruthy();
    expect(shownCode()).toBe('npm test');
    fireEvent.change(screen.getByLabelText('Note to go with the answer'), {
      target: { value: ' use pnpm ' },
    });
    await press(/No/);
    expect(actOn.mock.calls).toEqual([
      ['t1', 4, { do: 'pick', keys: ['2'], note: 'use pnpm', label: 'No' }],
    ]);
  });

  it('takes one answer while the last is on its way', async () => {
    let answered!: (ok: boolean) => void;
    actOn.mockReturnValueOnce(new Promise((resolve) => (answered = resolve)));
    show(permission);
    await settle();
    await press(/Yes/);
    expect(isOff(/No/)).toBe(true);
    await act(async () => answered(false));
    expect(isOff(/No/)).toBe(false);
  });

  it('is answered by its key, from the panel or an option but never from the note', async () => {
    show(permission);
    await settle();
    const note = screen.getByLabelText('Note to go with the answer');
    fireEvent.keyDown(note, { key: '2' });
    expect(actOn).not.toHaveBeenCalled();
    // Escape leaves the note; only from the panel does it cancel.
    fireEvent.keyDown(note, { key: 'Escape' });
    expect(actOn).not.toHaveBeenCalled();
    await act(async () => void fireEvent.keyDown(document.activeElement!, { key: '2' }));
    expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'pick', keys: ['2'], label: 'No' });
    await act(async () => void fireEvent.keyDown(button(/Yes/), { key: 'Escape' }));
    expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'cancel' });
  });

  it('has the arrow keys move among its answers, from the one chosen, and Enter is for that one', async () => {
    const chosen = { ...option('2', 'No'), selected: true };
    show({ ...permission, items: [option('1', 'Yes'), chosen, option('3', 'Later')] });
    await settle();
    const focused = () => document.activeElement?.textContent;
    const arrow = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    act(() => void focusDock(document.body));
    expect(focused()).toContain('No');
    arrow('ArrowDown');
    expect(focused()).toContain('Later');
    arrow('ArrowDown');
    expect(focused()).toContain('Later');
    arrow('Home');
    expect(focused()).toContain('Yes');
    expect(actOn).not.toHaveBeenCalled();
    await act(async () => void fireEvent.click(document.activeElement!));
    expect(actOn).toHaveBeenCalledWith('t1', 4, { do: 'pick', keys: ['1'], label: 'Yes' });
  });

  it('leaves the sideways arrows to the panel where it has a use for them', async () => {
    const tabbed = { chord: '←/→', action: 'switch' };
    show({ ...permission, hints: [tabbed] });
    await settle();
    await act(async () => void fireEvent.keyDown(button(/Yes/), { key: 'ArrowRight' }));
    expect(actOn.mock.calls).toEqual([['t1', 4, { do: 'press', chord: '→' }]]);
  });

  it('stays usable after an answer without effect, says so, and offers Enter alone', async () => {
    const hints = [
      { chord: 'enter', action: 'confirm' },
      { chord: 'esc', action: 'cancel' },
    ];
    const panel = { ...permission, isPrompt: false, hints };
    const { rerender } = show(panel);
    await settle();
    expect(screen.queryByRole('button', { name: /confirm/ })).toBeNull();
    await press(/No/);
    rerender(view(panel, 'nothing'));
    expect(screen.getByRole('status').textContent).toMatch(/^Nothing came of that/);
    expect(isOff(/Yes/)).toBe(false);
    await press(/confirm/);
    expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'press', chord: 'enter' });
    rerender(view(panel, 'changed'));
    expect(screen.getByRole('status').textContent).toMatch(/took that/);
    expect(isOff(/Close/)).toBe(false);
  });

  it('has no note where the prompt takes none', () => {
    show({ ...permission, hints: [] });
    expect(screen.queryByLabelText('Note to go with the answer')).toBeNull();
  });
});

it('links an address in its words, without the full stop after it', () => {
  const text = 'This session is available at https://claude.ai/code/x.';
  show({ ...permission, items: [{ kind: 'text', text }, option('1', 'Continue')] });
  const link = screen.getByRole<HTMLAnchorElement>('link');
  expect(link.textContent).toBe('https://claude.ai/code/x');
  expect(link.closest('p')?.textContent).toBe(text);
});

it('several options go in their own order, not the order ticked', async () => {
  show({ ...permission, input: { kind: 'number', min: 1, max: 2, several: true, typed: '' } });
  await settle();
  expect(isOff(/Submit/)).toBe(true);
  for (const box of screen.getAllByRole('checkbox').reverse()) fireEvent.click(box);
  await press(/Submit/);
  expect(actOn).toHaveBeenCalledWith('t1', 4, { do: 'pick', keys: ['1', '2'], note: undefined });
});

it('Enter on Cancel is for Cancel, whatever is ticked', async () => {
  show({ ...permission, input: { kind: 'number', min: 1, max: 2, several: true, typed: '' } });
  await settle();
  fireEvent.click(screen.getAllByRole('checkbox')[0]!);
  const passed = fireEvent.keyDown(button(/Cancel/), { key: 'Enter' });
  expect(passed).toBe(true); // The browser makes it the button's click.
  expect(actOn).not.toHaveBeenCalled();
});

it('a text line submits what is written, from what stood on it', async () => {
  show({ ...permission, input: { kind: 'text', value: 'as it was' } });
  await settle();
  const box = screen.getByLabelText<HTMLTextAreaElement>('Your answer');
  expect(box.value).toBe('as it was');
  fireEvent.change(box, { target: { value: 'teal' } });
  await act(async () => void fireEvent.keyDown(box, { key: 'Enter' }));
  expect(actOn).toHaveBeenCalledWith('t1', 4, { do: 'enter', text: 'teal' });
});

describe('a panel worked with keys', () => {
  const sent = () => actOn.mock.calls.map(([, , action]) => action);
  const field = () => screen.getByLabelText('Keys for Claude Code');
  const row = (label: string, focused = false): PanelItem => ({
    kind: 'row',
    state: 'on',
    label,
    name: label.split(', ')[0]!,
    about: label.split(', ')[1] ?? null,
    focused,
  });
  const rows: Panel = {
    ...permission,
    title: 'Skills',
    isPrompt: false,
    input: { kind: 'rows' },
    items: [row('alpha, user', true), row('beta, user'), row('gamma, user')],
    hints: [
      { chord: '↑/↓', action: 'navigate' },
      { chord: 'space', action: 'change' },
      { chord: 't', action: 'sort' },
      { chord: 'esc', action: 'close', does: 'close' },
    ],
  };
  const open = async (panel: Panel) => {
    const { rerender } = show(panel);
    await settle();
    act(() => void focusDock(document.body));
    expect(document.activeElement).toBe(field());
    return (next: Panel) => rerender(view(next));
  };

  it("one Dash can't read shows word for word, and takes every key and letter", async () => {
    await open({
      ...permission,
      fidelity: 'plain',
      raw: ['Something new', '> here'],
      hints: [],
      cursor: 1,
    });
    expect(screen.getByLabelText('What Claude Code shows').textContent).toBe('Something new> here');
    fireEvent.keyDown(field(), { key: 'ArrowUp' });
    fireEvent.keyDown(field(), { key: 'Enter' });
    fireEvent.change(field(), { target: { value: 'p' } });
    await press(/^Close$/);
    expect(sent()).toEqual([
      { do: 'press', chord: '↑' },
      { do: 'press', chord: 'enter' },
      { do: 'type', text: 'p' },
      { do: 'press', chord: 'esc' },
    ]);
  });

  /** An item, and the key pressed on it. */
  const use = (kind: string, label: string, chord: string) => ({
    do: 'use',
    item: { kind, label, nth: 0 },
    chord,
  });

  it('changes the row that is pressed, wherever Claude Code is by then', async () => {
    await open(rows);
    expect(button(/alpha/).getAttribute('aria-current')).toBe('true');
    await press(/gamma/);
    expect(sent()).toEqual([use('row', 'gamma, user', 'space')]);
    expect(document.activeElement).toBe(field());
  });

  it('opens the row that is pressed where rows have something to open', async () => {
    await open({
      ...rows,
      hints: [...rows.hints, { chord: 'enter', action: 'select', does: 'open' }],
    });
    await press(/beta/);
    expect(sent()).toEqual([use('row', 'beta, user', 'enter')]);
  });

  it('has buttons only for what nothing else on it does', async () => {
    await open(rows);
    expect(screen.getAllByRole('button').map((el) => el.textContent)).toEqual([
      expect.stringContaining('alpha'),
      expect.stringContaining('beta'),
      expect.stringContaining('gamma'),
      'tsort',
      'Close',
    ]);
  });

  it("goes to a form's field, opens its values, picks one of them, and flips one that is on or off", async () => {
    type Field = Extract<PanelItem, { kind: 'field' }>;
    const field = (label: string, holds: Field['holds'], value: string): Field => ({
      kind: 'field',
      label,
      required: false,
      value,
      holds,
      focused: false,
      expanded: null,
    });
    const value = (label: string, focused = false) =>
      ({ kind: 'fieldOption', label, checked: false, focused }) as const;
    const form = (...items: PanelItem[]): Panel => ({ ...rows, input: { kind: 'form' }, items });
    const [name, dry] = [field('Name', 'value', 'x'), field('Dry run', 'yesNo', 'Yes')];
    const target = field('Target', 'nothing', 'not set');
    const rerender = await open(form({ ...name, focused: true }, target, dry));
    await press(/Target/);
    await press(/Dry run/);
    rerender(
      form(
        name,
        { ...target, value: '', focused: true, expanded: true },
        value('one'),
        value('two', true),
        dry,
      ),
    );
    await settle();
    await press(/one/);
    expect(sent()).toEqual([
      use('field', 'Target', '→'),
      use('field', 'Dry run', 'space'),
      use('fieldOption', 'one', 'space'),
    ]);
  });

  it('answers a form by its buttons, wherever its keyboard is', async () => {
    const name: PanelItem = {
      kind: 'field',
      label: 'Name',
      required: true,
      value: 'x',
      holds: 'value',
      focused: true,
      expanded: null,
    };
    const buttons = [
      { label: 'Accept', selected: false },
      { label: 'Decline', selected: false },
    ];
    await open({
      ...rows,
      input: { kind: 'form' },
      items: [name, { kind: 'choice', options: buttons }],
      hints: [],
    });
    actOn.mockReturnValueOnce(new Promise(() => {}));
    await press(/Decline/);
    // Until that is taken, another press is none.
    await press(/Accept/);
    expect(sent()).toEqual([use('choice', 'Decline', 'enter')]);
  });
});

describe("Claude Code's settings", () => {
  const setting = (key: string, label: string, value: string): PanelItem => ({
    ...(option(key, label) as Extract<PanelItem, { kind: 'option' }>),
    value,
    ...((value === 'on' || value === 'off') && { isOn: value === 'on' }),
  });
  const config = (compact: string): Panel => ({
    ...permission,
    title: 'Settings',
    isPrompt: false,
    tabs: ['Status', 'Config', 'Usage'].map((name) => ({ name, selected: name === 'Config' })),
    settings: { part: 'Config', hasSwitches: true },
    items: [setting('1', 'Auto-compact', compact), setting('2', 'Theme', 'Dark mode')],
    hints: [{ chord: 'esc', action: 'save and close', does: 'close' }],
  });
  const toggle = () => screen.getByRole('switch', { name: 'Auto-compact' });

  it('are switches and values under their own name, not tabs', async () => {
    show(config('on'));
    screen.getByRole('heading', { name: 'Config' });
    expect(screen.queryByRole('radio')).toBeNull();
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(button(/Theme/).textContent).toContain('Dark mode');
  });

  it('flip at once, and stand as Claude Code says after', async () => {
    let answered!: (ok: boolean) => void;
    actOn.mockReturnValueOnce(new Promise((resolve) => (answered = resolve)));
    const { rerender } = show(config('on'));
    await settle();
    await act(async () => void fireEvent.click(toggle()));
    expect(actOn).toHaveBeenLastCalledWith('t1', 4, {
      do: 'pick',
      keys: ['1'],
      label: 'Auto-compact',
    });
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    rerender(view(config('off')));
    await act(async () => answered(true));
    expect(toggle().getAttribute('aria-checked')).toBe('false');
  });

  it('are found by what they are named or set to', async () => {
    show(config('on'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'dark' } });
    expect(screen.queryByRole('switch')).toBeNull();
    button(/Theme/);
  });

  it('give the keyboard back to the one whose choices were left', async () => {
    const { unmount } = show(config('on'));
    await settle();
    await press(/Theme/);
    // Its choices are another panel, and the settings after them another again.
    unmount();
    show(config('on'));
    act(() => void focusDock(document.body));
    expect(document.activeElement).toBe(button(/Theme/));
  });
});

it('one with only something to read shows that, closes with its button or Escape, and takes its keys', async () => {
  show({
    ...permission,
    title: '/btw what is this',
    isPrompt: false,
    input: { kind: 'read' },
    items: [{ kind: 'text', text: 'A repository.' }],
    hints: [
      { chord: 'c', action: 'copy' },
      { chord: 'esc', action: 'close', does: 'close' },
    ],
  });
  fireEvent.click(button(/^Close$/));
  expect(actOn).not.toHaveBeenCalled();
  await settle();
  screen.getByText('A repository.');
  expect(screen.queryByLabelText('What Claude Code shows')).toBeNull();
  await act(async () => void fireEvent.keyDown(button(/^Close$/), { key: 'c' }));
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'press', chord: 'c' });
  await press(/^Close$/);
  expect(actOn).toHaveBeenLastCalledWith('t1', 4, { do: 'cancel' });
});

it("the Remote Control panel shows its link's QR code, which answers nothing", async () => {
  const url = 'https://claude.ai/code/session_now';
  useRuntime.setState({ remoteControlStates: { t1: { url } } });
  show({
    ...permission,
    title: 'Remote Control',
    isPrompt: false,
    items: [
      { kind: 'text', text: `This session is available in the Claude mobile app and at ${url}.` },
      option('1', 'Disconnect this session'),
      option('2', 'Copy session link'),
    ],
    hints: [{ chord: 'esc', action: 'close', does: 'close' }],
  });
  await settle();
  await press(/^Show QR code$/);
  expect(useUi.getState().remoteControlModalPtyId).toBe('t1');
  expect(actOn).not.toHaveBeenCalled();
});

describe('a list', () => {
  const tabs = ['All', 'Mine', 'Shared'].map((name) => ({ name, selected: name === 'Mine' }));
  const list = (titles: string[], filter = ''): Panel => ({
    ...permission,
    title: 'Artifacts',
    isPrompt: false,
    tabs,
    input: { kind: 'number', min: 1, max: titles.length, several: false, typed: '' },
    items: [
      { kind: 'search', value: filter, placeholder: 'Search artifacts…', focused: false },
      ...titles.map((title, i) => option(String(i + 1), title)),
    ],
    hints: [
      { chord: '/', action: 'search', does: 'search' },
      { chord: '←/→', action: 'switch' },
      { chord: 'r', action: 'refresh' },
      { chord: 'esc', action: 'close', does: 'close' },
    ],
  });
  const many = Array.from({ length: 12 }, (_, i) => `Note ${i + 1}`);
  const field = () => screen.getByRole<HTMLInputElement>('textbox');
  const last = () => actOn.mock.calls.at(-1)?.[2];
  const key = (name: string) =>
    act(async () => void fireEvent.keyDown(document.activeElement!, { key: name }));
  const open = async (panel: Panel) => {
    const shown = show(panel);
    await settle();
    act(() => void focusDock(document.body));
    return shown;
  };

  it('too long for one key each is gone through with the arrows alone', async () => {
    await open(list(many));
    await key('2');
    expect(actOn).not.toHaveBeenCalled();
    await key('ArrowDown');
    await act(async () => void fireEvent.click(document.activeElement!));
    expect(last()).toEqual({ do: 'pick', keys: ['2'], label: 'Note 2' });
  });

  it('takes its letter keys for the option the keyboard is on', async () => {
    await open(list(many));
    await key('ArrowDown');
    await key('r');
    expect(last()).toEqual({ do: 'press', chord: 'r', option: '2' });
  });

  it('takes a Ctrl key it names from anywhere in it, and leaves the others alone', async () => {
    await open({ ...list(many), hints: [{ chord: 'ctrl+a', action: 'show all projects' }] });
    const press = (key: string, held: object) =>
      act(async () => void fireEvent.keyDown(document.activeElement!, { key, ...held }));
    await press('b', { ctrlKey: true });
    await press('a', { ctrlKey: true, metaKey: true });
    expect(actOn).not.toHaveBeenCalled();
    await press('a', { ctrlKey: true });
    expect(last()).toEqual({ do: 'press', chord: 'ctrl+a' });
  });

  it('shows another tab by a press or a sideways arrow, with no button for the arrows', async () => {
    await open(list(many));
    expect(screen.queryByRole('button', { name: /switch/ })).toBeNull();
    await key('ArrowRight');
    expect(last()).toEqual({ do: 'tab', name: 'Shared' });
    await act(async () => void fireEvent.click(screen.getByText('All', { selector: 'button *' })));
    expect(last()).toEqual({ do: 'tab', name: 'All' });
  });

  const tab = (name: string) => screen.getByRole('radio', { name: new RegExp(`^${name}`) });

  it('is left upwards for the search, then the tabs, and entered again the same way down', async () => {
    await open(list(many));
    await key('ArrowUp');
    expect(document.activeElement).toBe(field());
    await key('ArrowUp');
    expect(document.activeElement).toBe(tab('Mine'));
    await key('ArrowDown');
    expect(document.activeElement).toBe(field());
    await key('ArrowDown');
    expect(document.activeElement).toBe(button(/Note 1$/));
  });

  it('goes to the next tab from a tab too, the keyboard along with it', async () => {
    await open(list(many));
    act(() => tab('Mine').focus());
    await key('ArrowLeft');
    expect(last()).toEqual({ do: 'tab', name: 'All' });
    expect(document.activeElement).toBe(tab('All'));
  });

  it('goes round its tabs by Tab and Shift+Tab, from the search as well', async () => {
    const { rerender } = await open(list(many));
    await key('Tab');
    expect(last()).toEqual({ do: 'tab', name: 'Shared' });
    const onShared = tabs.map(({ name }) => ({ name, selected: name === 'Shared' }));
    rerender(view({ ...list(many), tabs: onShared }));
    await key('/');
    await key('Tab');
    expect(last()).toEqual({ do: 'tab', name: 'All' });
    await act(
      async () => void fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true }),
    );
    expect(last()).toEqual({ do: 'tab', name: 'Mine' });
  });

  it('shows how many each tab holds once that is known, the keyboard left where it is', async () => {
    const { rerender } = await open(list(many));
    act(() => tab('Mine').focus());
    rerender(view({ ...list(many), tabs: tabs.map((t, i) => ({ ...t, count: i + 3 })) }));
    expect(screen.getAllByRole('radio').map((el) => el.textContent)).toEqual([
      'All3',
      'Mine4',
      'Shared5',
    ]);
    expect(document.activeElement).toBe(tab('Mine'));
  });

  it('is searched from `/`, its options off until they are what was searched for', async () => {
    const { rerender } = await open(list(many));
    await key('/');
    expect(document.activeElement).toBe(field());
    fireEvent.change(field(), { target: { value: 'plan' } });
    expect(isOff(/Note 1$/)).toBe(true);
    await settle(400);
    expect(actOn.mock.calls.map(([, , action]) => action)).toEqual([
      { do: 'search', text: 'plan' },
    ]);
    rerender(view(list(['The plan'], 'plan')));
    expect(document.activeElement).toBe(field());
    expect(isOff(/The plan/)).toBe(false);
    await key('Enter');
    expect(document.activeElement).toBe(button(/The plan/));
  });

  it('keeps the keyboard when nothing is left of it, for the next search', async () => {
    const { rerender } = await open(list(many));
    rerender(view(list([], 'zzz')));
    expect(document.activeElement).toBe(field());
    fireEvent.change(field(), { target: { value: '' } });
    await settle(400);
    expect(last()).toEqual({ do: 'search', text: '' });
  });

  it('gives the last search back when the next one failed', async () => {
    await open(list(many));
    actOn.mockResolvedValueOnce(false);
    fireEvent.change(field(), { target: { value: 'plan' } });
    await settle(400);
    expect(field().value).toBe('');
    expect(isOff(/Note 1$/)).toBe(false);
  });
});

it('a menu over a list names its row, and goes back by its button, Escape or ←', async () => {
  show({
    ...permission,
    title: 'Actions for The plan',
    isPrompt: false,
    over: { title: 'Artifacts', lines: [], detail: 'private · 1d ago' },
    items: [option('1', 'Copy link')],
    hints: [{ chord: 'esc', action: 'go back', does: 'back' }],
  });
  await settle();
  screen.getByRole('heading', { name: 'Actions for The plan' });
  screen.getByText('Artifacts');
  screen.getByText('private · 1d ago');
  await press(/^Back$/);
  await act(async () => void fireEvent.keyDown(button(/Copy link/), { key: 'ArrowLeft' }));
  expect(actOn.mock.calls.map(([, , action]) => action)).toEqual([
    { do: 'cancel' },
    { do: 'cancel' },
  ]);
});

it('a menu that copies a link opens it too, by its row or `o`', async () => {
  show({
    ...permission,
    isPrompt: false,
    items: [option('1', 'Pin'), { ...option('2', 'Copy link'), copiesLink: true } as PanelItem],
  });
  await settle();
  await press(/Open in browser/);
  await act(async () => void fireEvent.keyDown(button(/Pin/), { key: 'o' }));
  const copies = expect.objectContaining({ key: '2', label: 'Copy link' });
  expect(openCopied.mock.calls).toEqual([
    ['t1', copies],
    ['t1', copies],
  ]);
  expect(actOn).not.toHaveBeenCalled();
});

it('text with tabs scrolls by the arrows, and gives the keyboard to its tabs from the top', async () => {
  show({
    ...permission,
    title: 'Status',
    isPrompt: false,
    tabs: ['Status', 'Usage'].map((name, i) => ({ name, selected: i === 0 })),
    input: { kind: 'read' },
    items: [{ kind: 'text', text: 'Version: 2.1.358' }],
    hints: [{ chord: 'esc', action: 'close', does: 'close' }],
  });
  await settle();
  act(() => void focusDock(document.body));
  await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' }));
  expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Status' }));
  await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' }));
  expect(document.activeElement).toBe(button(/^Close$/));
});

it('says its facts as a list, and what follows the options under them', () => {
  const text = (words: string): PanelItem => ({ kind: 'text', text: words });
  show({
    ...permission,
    title: 'Claude in Chrome',
    items: [
      text('Let Claude use your browser: open sites.'),
      text('Status: enabled'),
      text('cwd: /tmp'),
      text('Extension: installed'),
      option('1', 'Choose browser'),
      text('Learn more: https://code.claude.com/docs/en/chrome'),
    ],
  });
  expect(screen.getAllByRole('term').map((el) => el.textContent)).toEqual([
    'Status',
    'cwd',
    'Extension',
  ]);
  expect(screen.getAllByRole('definition').map((el) => el.textContent)).toEqual([
    'enabled',
    '/tmp',
    'installed',
  ]);
  const after = screen.getByRole('link').compareDocumentPosition(button(/Choose browser/));
  expect(after & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
});
