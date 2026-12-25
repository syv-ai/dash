// The stored keybindings: only the chords the user changed, by command id.
// The commands and their defaults are state/keyboard's registry.

import { caught } from '@shared/caught';
import { chord, chordSpec } from '@shared/keyChord';
import type { Os } from '@renderer/lib';

/** The user's changes to the default chords: command id → chords in written form; `[]` unbinds. */
export type KeyOverrides = Readonly<Record<string, readonly string[]>>;

/** The stored overrides; anything unreadable decodes to no override, so the default applies. */
export function decodeKeyOverrides(raw: string | null, on: Os): KeyOverrides {
  const stored = parseRecord(raw);
  if (!stored) return {};
  const entries = Object.entries(stored);
  if (entries.some(([, value]) => isLegacyChord(value))) return fromLegacy(entries, on);
  return Object.fromEntries(
    entries.filter((entry): entry is [string, string[]] => isChordList(entry[1])),
  );
}

function parseRecord(raw: string | null): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw ?? '');
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch (err) {
    caught('keybindings.parse', err);
    return null;
  }
}

function isChordList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((spec) => typeof spec === 'string' && readable(spec));
}

function readable(spec: string): boolean {
  try {
    chord(spec);
    return true;
  } catch (err) {
    caught('keybindings.readable', err);
    return false;
  }
}

/** A binding as stored when every one was kept whole, `mod` meaning ⌘ or Ctrl. */
interface LegacyChord {
  mod: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

/** Each old id's command id and the default it had, `Mod` for ⌘ or Ctrl. */
const LEGACY_IDS: Readonly<Record<string, readonly [id: string, oldDefault: string]>> = {
  newTask: ['task.new', 'Mod+n'],
  nextTask: ['task.next', 'Mod+Shift+k'],
  prevTask: ['task.prev', 'Mod+Shift+j'],
  findTask: ['palette.tasks', 'Mod+k'],
  stageAll: ['git.stageAll', 'Mod+Shift+a'],
  unstageAll: ['git.unstageAll', 'Mod+Shift+u'],
  commitGraph: ['git.commitGraph', 'Mod+Shift+g'],
  openSettings: ['app.settings', 'Mod+,'],
  toggleSidebar: ['app.toggleSidebar', 'Mod+b'],
  toggleInspector: ['task.toggleSidebar', 'Mod+Alt+b'],
  openFolder: ['project.openFolder', 'Mod+o'],
  closeDiff: ['app.back', 'Escape'],
  focusTerminal: ['pane.terminal', 'Mod+`'],
  toggleShellDrawer: ['terminal.toggleShell', 'Mod+j'],
  closeEditorTab: ['tab.close', 'Mod+w'],
};

function isLegacyChord(value: unknown): value is LegacyChord {
  const c = value as Partial<LegacyChord> | null;
  return (
    typeof c === 'object' &&
    c !== null &&
    typeof c.mod === 'boolean' &&
    typeof c.shift === 'boolean' &&
    typeof c.alt === 'boolean' &&
    typeof c.key === 'string'
  );
}

/**
 * Builds before per-command chords stored every binding, changed or not:
 * only one the user changed becomes an override, so the rest take the new
 * defaults (several moved). Ids nothing ever read are dropped.
 */
function fromLegacy(entries: readonly [string, unknown][], on: Os): KeyOverrides {
  const overrides: Record<string, string[]> = {};
  for (const [oldId, value] of entries) {
    const legacy = LEGACY_IDS[oldId];
    if (!legacy || !isLegacyChord(value)) continue;
    const [id, oldDefault] = legacy;
    const written = [value.mod && 'Mod', value.alt && 'Alt', value.shift && 'Shift', value.key];
    if (written.filter(Boolean).join('+') === oldDefault) continue;
    const mac = on === 'darwin';
    const spec = chordSpec({
      meta: value.mod && mac,
      ctrl: value.mod && !mac,
      alt: value.alt,
      shift: value.shift,
      key: value.key,
    });
    if (readable(spec)) overrides[id] = [spec];
  }
  return overrides;
}
