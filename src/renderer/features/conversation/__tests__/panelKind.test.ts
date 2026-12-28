import { describe, expect, it } from 'vitest';
import type { AskedLeave, AskedQuestions, Panel, PanelItem } from '@shared/conversation/panel';
import { panelKind } from '../panelKind';

/* Which one kind a panel is, where it could be more than one, and what goes with that. */

const said: PanelItem = { kind: 'text', text: 'Pick one' };
const row: PanelItem = {
  kind: 'option',
  key: '1',
  label: 'Yes',
  description: null,
  detail: null,
  selected: false,
  disabled: false,
  opens: false,
};
const NUMBER = { kind: 'number', min: 1, max: 1, several: false, typed: '' } as const;
const SEVERAL = { ...NUMBER, several: true };
const TEXT = { kind: 'text', value: 'teal' } as const;
const READ = { kind: 'read' } as const;

const panel = (is: Partial<Panel> = {}): Panel => ({
  fidelity: 'parsed',
  title: 'Model',
  from: null,
  tabs: [],
  over: null,
  onTabs: false,
  isPrompt: false,
  input: NUMBER,
  items: [said, row],
  hints: [],
  announced: [],
  raw: [],
  cursor: null,
  ...is,
});
const leave: AskedLeave = {
  kind: 'leave',
  to: 'run',
  question: null,
  file: null,
  about: null,
  command: ['npm test'],
  plan: null,
  items: [],
};
const questions: AskedQuestions = {
  kind: 'questions',
  steps: [{ name: 'Colour', state: 'now' }],
  isReview: false,
  question: 'Which colour?',
  ownKey: null,
  items: [],
};
const switches = { part: 'Config', hasSwitches: true };

it('is the first kind that fits, of those it could be', () => {
  const all = { tasks: [], settings: switches, asks: leave };
  const kinds = [
    panel({ ...all, input: READ }),
    panel({ ...all, tasks: undefined, input: READ }),
    panel({ ...all, tasks: undefined, fidelity: 'plain' }),
    panel({ ...all, tasks: undefined }),
    panel({ asks: leave }),
    panel({ asks: questions }),
    panel({ input: TEXT }),
    panel(),
  ].map((one) => panelKind(one).kind);
  expect(kinds).toEqual([
    'tasks',
    'reading',
    'keyed',
    'settings',
    'leave',
    'question',
    'text',
    'options',
  ]);
});

it('is worked with keys where not all there is to read is on screen', () => {
  const more: PanelItem = { kind: 'more', count: 3, where: 'below' };
  const scrolls = [{ chord: '↑/↓', action: 'scroll' }];
  expect(panelKind(panel({ input: READ, items: [said, more] })).kind).toBe('keyed');
  expect(panelKind(panel({ input: READ, hints: scrolls })).kind).toBe('keyed');
  expect(panelKind(panel({ input: READ, fidelity: 'plain' })).kind).toBe('keyed');
});

describe('its answers', () => {
  it('are one or several, for a permission too', () => {
    expect(panelKind(panel())).toMatchObject({ above: [said], isSeveral: false });
    expect(panelKind(panel({ input: SEVERAL }))).toMatchObject({ isSeveral: true });
    expect(panelKind(panel({ input: SEVERAL, asks: leave }))).toMatchObject({
      kind: 'leave',
      leave,
      isSeveral: true,
    });
  });

  it('in words start from what stands there, under all that is said', () => {
    expect(panelKind(panel({ input: TEXT }))).toMatchObject({
      above: [said, row],
      initial: 'teal',
    });
  });

  it('to a question in words, or for whether to send them, are not picked as its own are', () => {
    const asks = { ...questions, items: [said] };
    expect(panelKind(panel({ input: TEXT, asks }))).toMatchObject({ kind: 'text', above: [said] });
    const confirm = { kind: 'confirm', typed: '' } as const;
    expect(panelKind(panel({ input: confirm, asks: { ...asks, isReview: true } }))).toMatchObject({
      kind: 'options',
      above: [said],
      head: { title: 'Send these answers?', isAsking: true },
    });
  });
});

describe('its head', () => {
  const titleOf = (is: Partial<Panel>) => panelKind(panel(is)).head?.title;

  it('says what is asked, or else what it is', () => {
    expect(titleOf({})).toBe('Model');
    expect(titleOf({ settings: switches })).toBe('Config');
    expect(titleOf({ tasks: [] })).toBe('Background tasks');
    expect(titleOf({ input: TEXT, asks: questions })).toBe('Which colour?');
    expect(titleOf({ input: TEXT, asks: leave })).toBe('Run this command?');
  });

  it('is left to the view of what is asked, and to the lines of one that is not sure', () => {
    for (const asks of [leave, questions]) {
      expect(panelKind(panel({ asks })).head).toBeNull();
      expect(panelKind(panel({ asks, fidelity: 'plain' })).head).toBeNull();
    }
    expect(panelKind(panel({ asks: questions }))).toMatchObject({ title: 'Which colour?' });
    expect(panelKind(panel({ asks: { ...questions, question: null } }))).toMatchObject({
      title: 'Model',
    });
  });

  it('waits for no answer where there is only something to read or look at', () => {
    const isAsking = (is: Partial<Panel>) => panelKind(panel(is)).head?.isAsking;
    expect([{}, { input: READ }, { tasks: [] }].map(isAsking)).toEqual([true, false, false]);
  });
});

it('shows an answer in itself where rows or settings change with it', () => {
  const saysItself = (is: Partial<Panel>) => panelKind(panel(is)).saysItself;
  expect(saysItself({})).toBe(false);
  expect(saysItself({ input: { kind: 'rows' } })).toBe(true);
  expect(saysItself({ settings: { part: 'Status', hasSwitches: false } })).toBe(true);
});
