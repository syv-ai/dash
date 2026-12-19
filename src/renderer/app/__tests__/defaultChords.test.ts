import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit, type Teardown } from '@renderer/platform';
import type { Chord } from '@shared/keyChord';
import type { Os } from '@renderer/lib';
import {
  chordsOf,
  commands,
  conflicts,
  paneCommands,
  resolveKey,
  type Candidate,
  type PaneKind,
} from '@renderer/state/keyboard';
import { gitCommands } from '@renderer/features/git';
import { sidebarCommands } from '@renderer/features/sidebar';
import { projectCommands } from '@renderer/features/projects';
import { settingsCommands } from '@renderer/features/settings';
import { inspectorCommands } from '@renderer/features/inspector';
import { editorCommands } from '@renderer/features/editor';
import { reviewCommands } from '@renderer/features/review';
import { paletteCommands } from '@renderer/features/palette';
import { taskCommands } from '@renderer/features/tasks';
import { commentCommands } from '@renderer/features/comments';
import { terminalKeyAction } from '@renderer/features/terminal';
import { shellCommandsModule } from '../commands';
import { createLayout } from '../layout/layoutStore';

/*
 * Every default chord of every command the app registers, on each OS: it
 * reaches its command wherever the command applies, and none is a key the
 * terminal keeps for itself.
 */

vi.mock('@renderer/features/terminal/browser', () => ({ sessionRegistry: {} }));

const OSES: readonly Os[] = ['darwin', 'linux', 'win32'];
const KINDS: readonly PaneKind[] = [
  'appSidebar',
  'agentTerminal',
  'shellDrawer',
  'editor',
  'sidebarList',
  'details',
];
const TERMINALS: readonly PaneKind[] = ['agentTerminal', 'shellDrawer'];

let stops: Teardown[] = [];
beforeAll(() => {
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock(),
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  stops = [
    commands.register([
      ...paneCommands,
      ...gitCommands,
      ...sidebarCommands,
      ...projectCommands,
      ...settingsCommands,
      ...inspectorCommands,
      ...editorCommands,
      ...reviewCommands,
      ...paletteCommands,
      ...taskCommands,
      ...commentCommands,
    ]),
    runInit(shellCommandsModule(createLayout().actions).init),
  ];
});
afterAll(() => {
  for (const stop of stops.reverse()) stop();
  vi.unstubAllGlobals();
});

const CODES: Readonly<Record<string, string>> = { '`': 'Backquote', ',': 'Comma' };

/** The key event a chord's keys make on a US layout. */
function eventOf(c: Chord) {
  const code = c.physical
    ? c.key
    : /^[a-z]$/.test(c.key)
      ? `Key${c.key.toUpperCase()}`
      : /^\d$/.test(c.key)
        ? `Digit${c.key}`
        : (CODES[c.key] ?? c.key);
  return {
    type: 'keydown',
    metaKey: c.meta,
    ctrlKey: c.ctrl,
    altKey: c.alt,
    shiftKey: c.shift,
    // A physical chord's character is whatever the layout makes of it.
    key: c.physical ? '§' : c.key,
    code,
    repeat: false,
    defaultPrevented: false,
  };
}

const defaults = (on: Os) =>
  commands
    .all()
    .flatMap((command) => chordsOf(command.id, on).map((chord) => ({ command, chord })));

describe('the default chords', () => {
  it.each(OSES)('each resolves to its command in each pane kind it applies in, on %s', (on) => {
    const handlers = new Map(commands.all().map((c) => [c.id, () => {}]));
    const candidates: Candidate[] = commands.all().map((command) => ({
      command,
      chords: chordsOf(command.id, on),
      handler: handlers.get(command.id)!,
    }));
    const missed: string[] = [];
    for (const { command, chord } of defaults(on)) {
      const e = eventOf(chord);
      const strong = chord.meta || chord.ctrl || chord.alt || /^F\d+$/.test(chord.key);
      const bareCtrl = chord.ctrl && !chord.meta && !chord.alt && !chord.shift;
      for (const kind of command.panes ?? KINDS) {
        // The terminal keeps bare Ctrl chords and Escape (the platform rule).
        const terminal = TERMINALS.includes(kind);
        if (terminal && (!strong || (bareCtrl && !/^(Tab|PageUp|PageDown)$/.test(chord.key)))) {
          continue;
        }
        const ctx = { os: on, pane: { kind }, paneOwns: false, typing: false, suspended: false };
        const verdict = resolveKey(e, strong ? 'capture' : 'bubble', ctx, candidates);
        if (!verdict.take || verdict.run !== handlers.get(command.id)) {
          missed.push(`${command.id} in ${kind}`);
        }
      }
    }
    expect(missed).toEqual([]);
  });

  it.each(OSES)('have no conflict on %s', (on) => {
    expect(conflicts(commands.all(), (id) => chordsOf(id, on))).toEqual(new Map());
  });

  // A command that never applies in a terminal (⌘F in the sidebar's list) may
  // share a key the terminal keeps: the two never meet.
  it('none that applies in a terminal is one the terminal owns, but git.stageAll off macOS', () => {
    const owned = OSES.flatMap((on) =>
      defaults(on)
        .filter(({ command }) => !command.panes || command.panes.some((k) => TERMINALS.includes(k)))
        .filter(({ chord }) =>
          [true, false].some(
            (shellOnly) =>
              terminalKeyAction(eventOf(chord), on, {
                shellOnly,
                hasSelection: true,
                canFind: true,
              }).kind !== 'pass',
          ),
        )
        .map(({ command }) => `${command.id} on ${on}`),
    );
    expect(owned).toEqual(['git.stageAll on linux', 'git.stageAll on win32']);
  });
});
