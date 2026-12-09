import React, { useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { chord, chordSpec, type Chord } from '@shared/keyChord';
import { useSettings, type KeyOverrides } from '@renderer/state/settings';
import {
  chordsOf,
  conflicts,
  defaultKeys,
  dispatcher,
  useCommands,
  type Command,
} from '@renderer/state/keyboard';
import { Badge, Button, Keys } from '@renderer/ui/primitives';
import { FormSection, NoteLine, SettingRow } from '@renderer/ui/blocks';
import { IconButton } from '@renderer/ui/components';
import { useDomEvent } from '@renderer/ui/hooks';
import { chordFromEvent, chordKeys, LIST_KEYS, os, TYPE_AHEAD_KEYS } from '@renderer/lib';
import { editorKeptKeys } from '@renderer/features/editor';
import { terminalKeptKeys } from '@renderer/features/terminal';

/** A range of commands Settings shows as one row: its first chord, the digit read as 1–9. */
const RANGES = [
  { label: 'Jump to task', first: 'task.jump.1' },
  { label: 'Jump to project', first: 'project.jump.1' },
];

/** Monaco saves the file itself; listed so the key can be found. */
const SAVE_FILE = { darwin: 'Meta+s', other: 'Ctrl+s' };

/** A bare key as its keycap. */
const keyCap = (key: string) =>
  chordKeys({ meta: false, ctrl: false, alt: false, shift: false, key })[0]!;

export const KEYBINDINGS_HINT = 'Click a shortcut, then press the new keys. Esc cancels.';

/** Every listed command by category, in registration order. */
function byCategory(list: readonly Command[]): { category: string; items: Command[] }[] {
  const groups = new Map<string, Command[]>();
  for (const command of list) {
    groups.set(command.category, [...(groups.get(command.category) ?? []), command]);
  }
  return [...groups].map(([category, items]) => ({ category, items }));
}

/** 'A', 'A and B', 'A, B and C'. */
const andList = (words: readonly string[]): string =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/** A row's note when its chord also reaches other commands where it applies. */
function clashNote(
  clashes: ReadonlyMap<string, readonly string[]>,
  all: readonly Command[],
  id: string,
) {
  const others = clashes.get(id);
  if (!others) return undefined;
  const labels = others.map((other) => all.find((c) => c.id === other)?.label ?? other);
  return <NoteLine tone="warn">Also bound to {andList(labels)}</NoteLine>;
}

/** The overrides with `command` bound to `recorded`; none kept when it is the default. */
function rebound(overrides: KeyOverrides, command: Command, recorded: Chord): KeyOverrides {
  const rest = withoutOverride(overrides, command.id);
  const spec = chordSpec(recorded);
  const defaults = defaultKeys(command);
  return defaults.length === 1 && defaults[0] === spec ? rest : { ...rest, [command.id]: [spec] };
}

function withoutOverride(overrides: KeyOverrides, id: string): KeyOverrides {
  return Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== id));
}

/** Puts every shortcut back; in the section's header. */
export function ResetAllKeybindings() {
  const modified = useSettings((s) => Object.keys(s.keybindings).length > 0);
  const setKeybindings = useSettings((s) => s.setKeybindings);
  return (
    <Button variant="ghost" size="sm" disabled={!modified} onClick={() => setKeybindings({})}>
      <RotateCcw size={14} strokeWidth={1.8} />
      Reset all
    </Button>
  );
}

export function KeybindingsTab() {
  const all = useCommands();
  const listed = all.filter((c) => c.listed !== false);
  // Subscribed so a rebinding redraws; chordsOf reads the overrides itself.
  const overrides = useSettings((s) => s.keybindings);
  const setKeybindings = useSettings((s) => s.setKeybindings);
  const fixed = listed.filter((c) => c.rebindable === false);
  const clashes = conflicts(all, (id) => chordsOf(id));

  return (
    <>
      {byCategory(listed.filter((c) => c.rebindable !== false)).map((group) => (
        <FormSection key={group.category} title={group.category}>
          {group.items.map((command) => {
            const modified = command.id in overrides;
            return (
              <SettingRow
                key={command.id}
                note={clashNote(clashes, all, command.id)}
                label={
                  <span className="flex items-center gap-2">
                    {command.label}
                    {modified && <Badge size="sm">Changed</Badge>}
                  </span>
                }
                control={
                  <span className="flex items-center gap-1">
                    <KeyRecorder
                      label={command.label}
                      chords={chordsOf(command.id)}
                      onChange={(c) => setKeybindings(rebound(overrides, command, c))}
                    />
                    <IconButton
                      size="sm"
                      title={modified ? 'Reset to default' : 'Default'}
                      disabled={!modified}
                      onClick={() => setKeybindings(withoutOverride(overrides, command.id))}
                    >
                      <RotateCcw size={14} strokeWidth={1.8} />
                    </IconButton>
                  </span>
                }
              />
            );
          })}
        </FormSection>
      ))}

      <FormSection title="Fixed" hint="Not rebindable.">
        {fixed.map((command) => (
          <SettingRow
            key={command.id}
            label={command.label}
            note={clashNote(clashes, all, command.id)}
            control={<ChordKeys chords={chordsOf(command.id)} />}
          />
        ))}
        {RANGES.map(({ label, first }) => {
          const keys = chordsOf(first)[0];
          return (
            <SettingRow
              key={first}
              label={`${label} 1–9`}
              control={keys && <Keys keys={[...chordKeys(keys).slice(0, -1), '1–9']} />}
            />
          );
        })}
      </FormSection>

      <FormSection
        title="Lists"
        hint="The same in every list: files, history, PRs, threads, tasks."
      >
        {LIST_KEYS.map(({ keys, does }) => (
          <SettingRow
            key={does}
            label={does}
            control={
              <span className="flex items-center gap-2">
                {keys.map((key) => (
                  <Keys key={key} keys={[keyCap(key)]} />
                ))}
              </span>
            }
          />
        ))}
        <SettingRow
          label="Jump to the row starting with what you type"
          control={<Keys keys={[TYPE_AHEAD_KEYS]} />}
        />
      </FormSection>

      <FormSection
        title="In the terminal"
        hint="Kept by the terminal, over any shortcut on the same keys."
      >
        {terminalKeptKeys(os).map(({ does, chord: c }) => (
          <SettingRow key={does} label={does} control={<ChordKeys chords={[c]} />} />
        ))}
      </FormSection>

      <FormSection
        title="In the editor"
        hint="Kept by the open file, over any shortcut on the same keys."
      >
        <SettingRow
          label="Save file"
          control={
            <ChordKeys chords={[chord(os === 'darwin' ? SAVE_FILE.darwin : SAVE_FILE.other)]} />
          }
        />
        {editorKeptKeys(os).map(({ does, chord: c }) => (
          <SettingRow key={does} label={does} control={<ChordKeys chords={[c]} />} />
        ))}
      </FormSection>
    </>
  );
}

/** Each chord as its keycaps, side by side. */
function ChordKeys({ chords }: { chords: readonly Chord[] }) {
  if (chords.length === 0) return <span className="type-caption">None</span>;
  return (
    <span className="flex items-center gap-2">
      {chords.map((c) => (
        <Keys key={chordSpec(c)} keys={chordKeys(c)} />
      ))}
    </span>
  );
}

const suspendKeys = () => dispatcher.suspend();

/** The shortcut as keys; click to record a new one. */
function KeyRecorder({
  label,
  chords,
  onChange,
}: {
  label: string;
  chords: readonly Chord[];
  onChange: (c: Chord) => void;
}) {
  const [recording, setRecording] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  // Recording over: the button lets go of the focus it took on the click.
  const stop = () => {
    setRecording(false);
    ref.current?.blur();
  };

  // Every key is the recorder's: it listens on window in the capture phase,
  // the first stop of any keydown, and stops it there, so Esc cancels the
  // recording and never reaches the Settings dialog's Esc (Radix listens on
  // document).
  useDomEvent(
    recording ? window : null,
    'keydown',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        stop();
        return;
      }
      const recorded = chordFromEvent(e);
      if (!recorded) return;
      onChange(recorded);
      stop();
    },
    { capture: true },
  );

  return (
    <Button
      ref={ref}
      variant={recording ? 'secondary' : 'ghost'}
      size="sm"
      aria-label={`${label}: change shortcut`}
      onClick={() => setRecording(true)}
    >
      {recording ? (
        // Mounted only while recording: the app's own keys stand aside until it
        // unmounts, so the chord pressed is recorded rather than run.
        <span ref={suspendKeys} className="motion-safe:animate-pulse">
          Press keys…
        </span>
      ) : (
        <ChordKeys chords={chords} />
      )}
    </Button>
  );
}
