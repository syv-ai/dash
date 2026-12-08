// The app's key bindings: the registry, its defaults and where they persist.
// Matching and labelling a chord is lib/keys.

import { chord, chordSpec } from '@shared/keyChord';
import type { KeyBinding, Os } from '@renderer/lib';

export type KeyBindingMap = Record<string, KeyBinding>;

export const DEFAULT_KEYBINDINGS: KeyBindingMap = {
  // ── Tasks ──
  newTask: {
    id: 'newTask',
    label: 'New task',
    category: 'Tasks',
    mod: true,
    shift: false,
    alt: false,
    key: 'n',
  },
  nextTask: {
    id: 'nextTask',
    label: 'Next task',
    category: 'Tasks',
    mod: true,
    shift: true,
    alt: false,
    key: 'k',
  },
  prevTask: {
    id: 'prevTask',
    label: 'Previous task',
    category: 'Tasks',
    mod: true,
    shift: true,
    alt: false,
    key: 'j',
  },
  findTask: {
    id: 'findTask',
    label: 'Find task',
    category: 'Tasks',
    mod: true,
    shift: false,
    alt: false,
    key: 'k',
  },
  // ── Git ──
  stageAll: {
    id: 'stageAll',
    label: 'Stage all files',
    category: 'Git',
    mod: true,
    shift: true,
    alt: false,
    key: 'a',
  },
  unstageAll: {
    id: 'unstageAll',
    label: 'Unstage all files',
    category: 'Git',
    mod: true,
    shift: true,
    alt: false,
    key: 'u',
  },
  commitGraph: {
    id: 'commitGraph',
    label: 'Commit graph',
    category: 'Git',
    mod: true,
    shift: true,
    alt: false,
    key: 'g',
  },
  // ── Navigation ──
  openSettings: {
    id: 'openSettings',
    label: 'Open settings',
    category: 'Navigation',
    mod: true,
    shift: false,
    alt: false,
    key: ',',
  },
  toggleSidebar: {
    id: 'toggleSidebar',
    label: 'Toggle sidebar',
    category: 'Navigation',
    mod: true,
    shift: false,
    alt: false,
    key: 'b',
  },
  toggleInspector: {
    id: 'toggleInspector',
    label: 'Toggle task sidebar',
    category: 'Navigation',
    mod: true,
    shift: false,
    alt: true,
    key: 'b',
  },
  openFolder: {
    id: 'openFolder',
    label: 'Open folder',
    category: 'Navigation',
    mod: true,
    shift: false,
    alt: false,
    key: 'o',
  },
  closeDiff: {
    id: 'closeDiff',
    label: 'Close overlay',
    category: 'Navigation',
    mod: false,
    shift: false,
    alt: false,
    key: 'Escape',
  },
  focusTerminal: {
    id: 'focusTerminal',
    label: 'Focus terminal',
    category: 'Navigation',
    mod: true,
    shift: false,
    alt: false,
    key: '`',
  },
  toggleShellDrawer: {
    id: 'toggleShellDrawer',
    label: 'Toggle shell',
    category: 'Navigation',
    mod: true,
    shift: false,
    alt: false,
    key: 'j',
  },
  // ── Terminal ──
  findInTerminal: {
    id: 'findInTerminal',
    label: 'Find in terminal',
    category: 'Terminal',
    mod: true,
    shift: false,
    alt: false,
    key: 'f',
  },
  // ── Editor ──
  saveFile: {
    id: 'saveFile',
    label: 'Save file',
    category: 'Editor',
    mod: true,
    shift: false,
    alt: false,
    key: 's',
  },
  closeEditorTab: {
    id: 'closeEditorTab',
    label: 'Close editor tab',
    category: 'Editor',
    mod: true,
    shift: false,
    alt: false,
    key: 'w',
  },
};

/** A stored (possibly older) keybindings JSON merged onto the defaults, so new bindings appear. */
export function parseKeybindings(raw: string | null): KeyBindingMap {
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<KeyBindingMap>;
      const merged: KeyBindingMap = {};
      for (const [id, def] of Object.entries(DEFAULT_KEYBINDINGS)) {
        merged[id] = parsed[id] ? { ...def, ...parsed[id] } : { ...def };
      }
      return merged;
    } catch {
      /* ignore */
    }
  }
  return { ...DEFAULT_KEYBINDINGS };
}

/** Bindings by category, in definition order. */
export function groupByCategory(
  bindings: KeyBindingMap,
): { category: string; items: KeyBinding[] }[] {
  const groups: { category: string; items: KeyBinding[] }[] = [];
  const seen = new Set<string>();

  for (const binding of Object.values(bindings)) {
    if (!seen.has(binding.category)) {
      seen.add(binding.category);
      groups.push({ category: binding.category, items: [] });
    }
    groups.find((g) => g.category === binding.category)!.items.push(binding);
  }

  return groups;
}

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
  } catch {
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
  } catch {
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
