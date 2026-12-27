import { describe, expect, it } from 'vitest';
import { chordBytes, hintedChords, takesChord, type Hint, type Panel } from '../panel';

const panel = (input: Panel['input'], hints: Hint[] = []): Panel => ({
  fidelity: 'parsed',
  title: 'A panel',
  from: null,
  tabs: [],
  over: null,
  onTabs: false,
  isPrompt: false,
  input,
  items: [],
  hints,
  announced: [],
  raw: [],
  cursor: null,
});

describe('chordBytes', () => {
  it.each([
    ['esc', ['\x1b']],
    ['ctrl+g', ['\x07']],
    ['opt+p', ['\x1bp']],
    ['ctrl+x ctrl+e', ['\x18', '\x05']],
    ['d twice', ['d', 'd']],
    ['↑', ['\x1b[A']],
  ])('%s', (chord, keys) => expect(chordBytes(chord)).toEqual(keys));

  it.each(['cmd+k', 'pgup', ''])('has none for "%s"', (chord) =>
    expect(chordBytes(chord)).toBeNull(),
  );
});

it('hintedChords gives each key of a hint its own button, and leaves out what is no key', () => {
  const hints = [
    { chord: '↑/↓', action: 'navigate' },
    { chord: '/', action: 'search' },
    { chord: 'type', action: 'filter' },
  ];
  expect(hintedChords(panel({ kind: 'rows' }, hints))).toEqual([
    { chord: '↑', action: 'navigate' },
    { chord: '↓', action: 'navigate' },
    { chord: '/', action: 'search' },
  ]);
});

describe('takesChord', () => {
  const question = panel({ kind: 'number', min: 1, max: 2, several: false, typed: '' }, [
    { chord: 'ctrl+e', action: 'explain' },
  ]);

  it('takes only what a question hints at, where another key could answer it', () => {
    expect(takesChord(question, 'ctrl+e')).toBe(true);
    expect(takesChord(question, 'enter')).toBe(false);
  });

  it('takes any key on a list, or on what Dash cannot read', () => {
    expect(takesChord(panel({ kind: 'rows' }), 'enter')).toBe(true);
    expect(takesChord({ ...question, fidelity: 'plain' }, 'enter')).toBe(true);
  });
});
