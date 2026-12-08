import { create } from 'zustand';
import type { Teardown } from '@renderer/platform';
import { focus, type Pane, type PaneId, type PaneKind } from './focus';

/** A named action: what a chord, a menu item and the palette run. */
export interface Command {
  /** Dotted, by area: 'tab.close', 'view.files'. */
  id: string;
  label: string;
  category: string;
  /** Default chords in keyChord's written form; absent: palette only. */
  keys?: { darwin: readonly string[]; other: readonly string[] };
  /** The panes it applies in; absent: any, or none focused. */
  panes?: readonly PaneKind[];
  /** Read at the key: false makes it inert (no git, nothing open). */
  enabled?: () => boolean;
  /** Absent: the focused pane supplies the handler. */
  run?: () => void;
  /** false: listed in Settings as fixed. Default true. */
  rebindable?: boolean;
  /** false: left out of the palette and the Settings list. Default true. */
  listed?: boolean;
}

const useRegistry = create<{ list: readonly Command[] }>(() => ({ list: [] }));

const paneOf = (pane: PaneId | null | undefined): Pane | null =>
  pane === undefined ? focus.pane() : pane === null ? null : (focus.get(pane) ?? null);

/** Every command, in registration order: the order that settles two on one chord. */
export const commands = {
  /** Throws on an id already registered. */
  register(list: readonly Command[]): Teardown {
    const ids = new Set(useRegistry.getState().list.map((c) => c.id));
    for (const command of list) {
      if (ids.has(command.id)) throw new Error(`Command registered twice: ${command.id}`);
      ids.add(command.id);
    }
    useRegistry.setState((s) => ({ list: [...s.list, ...list] }));
    return () => useRegistry.setState((s) => ({ list: s.list.filter((c) => !list.includes(c)) }));
  },

  /** Calls `listener` whenever a list registers or is torn down. */
  subscribe(listener: () => void): Teardown {
    return useRegistry.subscribe(listener);
  },

  all(): readonly Command[] {
    return useRegistry.getState().list;
  },

  get(id: string): Command | undefined {
    return useRegistry.getState().list.find((c) => c.id === id);
  },

  /** Its handler now, in `pane` (default: the focused one; null: none): the pane's, else `run`. Null when inert. */
  handler(id: string, pane?: PaneId | null): (() => void) | null {
    const command = commands.get(id);
    if (!command || command.enabled?.() === false) return null;
    const at = paneOf(pane);
    if (command.panes && !(at && command.panes.includes(at.kind))) return null;
    return (at && focus.handlerIn(at, id)) ?? command.run ?? null;
  },

  /** Run it if active; false when inert. */
  run(id: string, pane?: PaneId | null): boolean {
    const handler = commands.handler(id, pane);
    handler?.();
    return handler !== null;
  },
};

/** Every command, re-rendering as commands register. */
export function useCommands(): readonly Command[] {
  return useRegistry((s) => s.list);
}
