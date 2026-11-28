// The app's key bindings: the registry, its defaults and where they persist.
// Matching and labelling a chord is lib/keys.

import type { KeyBinding } from '@renderer/lib';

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

const STORAGE_KEY = 'keybindings';

/** Merge a stored (possibly partial/older) keybindings JSON string onto the
 *  defaults so newly-added bindings always appear. null/invalid → defaults. */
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

export function loadKeybindings(): KeyBindingMap {
  return parseKeybindings(localStorage.getItem(STORAGE_KEY));
}

export function saveKeybindings(bindings: KeyBindingMap): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
}

/** Group bindings by category, preserving definition order */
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
