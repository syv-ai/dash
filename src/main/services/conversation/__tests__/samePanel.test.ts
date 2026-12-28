import { describe, expect, it } from 'vitest';
import type { Panel, PanelItem } from '@shared/conversation/panel';
import { followsAs } from '../samePanel';

const option = (label: string, selected = false): PanelItem => ({
  kind: 'option',
  key: '1',
  label,
  description: null,
  detail: null,
  selected,
  disabled: false,
  opens: false,
});
const search = (value: string): PanelItem => ({
  kind: 'search',
  value,
  placeholder: null,
  focused: false,
});
const panel = (over: Partial<Panel> = {}): Panel => ({
  fidelity: 'parsed',
  title: 'A panel',
  from: null,
  tabs: [],
  over: null,
  onTabs: false,
  isPrompt: false,
  input: { kind: 'number', min: 1, max: 1, several: false, typed: '' },
  items: [option('Theme: dark')],
  hints: [],
  announced: [],
  raw: [],
  cursor: null,
  ...over,
});
const onTab = (shown: string, label: string) =>
  panel({
    tabs: ['All', 'Mine'].map((name) => ({ name, selected: name === shown })),
    items: [option(label)],
  });
const typed: Panel['input'] = { kind: 'number', min: 1, max: 1, several: false, typed: '1' };
const prompt = panel({ isPrompt: true });

describe('followsAs', () => {
  it.each([
    ['with another value set', panel(), panel({ items: [option('Theme: light', true)] })],
    [
      'searched',
      panel({ items: [search('')] }),
      panel({ items: [search('plan'), option('Plan')] }),
    ],
    ['on another tab', onTab('All', 'One'), onTab('Mine', 'Two')],
  ])('keeps a panel %s', (_, before, now) => expect(followsAs(before, now)).toBe('kept'));

  it('knows a prompt by its words, whatever was typed on it', () => {
    expect(followsAs(prompt, { ...prompt, input: typed })).toBe('samePrompt');
  });

  it.each([
    ['a prompt of that title that offers something else', { items: [option('No')] }],
    ['a prompt of that title that is worked with keys', { input: { kind: 'rows' } }],
    ['the same question from another agent', { from: 'an agent' }],
  ] satisfies [string, Partial<Panel>][])('takes %s for another', (_, differs) =>
    expect(followsAs(prompt, { ...prompt, ...differs })).toBe('another'),
  );
});
