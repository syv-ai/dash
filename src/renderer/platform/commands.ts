import type { Unsubscribe } from './bus';

/*
 * Commands by id: what a key binding runs when the code that can run it is
 * not a store (a panel's imperative handle, a dialog's local state). The
 * caller that runs them owns a registry, typed by its map of id to
 * arguments; whoever owns the work registers it (a view does so with
 * `useCommand`). One owner per id: the latest registration wins, and its
 * unregister only removes itself.
 */

/** Each command's arguments by id, e.g. `{ newTask: [projectId: string] }`. */
export type CommandMap<M> = { [K in keyof M]: unknown[] };

export interface Command<A extends unknown[] = []> {
  run(...args: A): void;
  /** Whether it would do anything now (Escape asks before it closes); default yes. */
  enabled?(): boolean;
}

export interface CommandRegistry<M extends CommandMap<M>> {
  register<K extends keyof M>(id: K, command: Command<M[K]>): Unsubscribe;
  /** Whether `id` is registered and enabled. */
  enabled(id: keyof M): boolean;
  /** Run `id` if it is registered; nothing otherwise (a dev build says so). */
  run<K extends keyof M>(id: K, ...args: M[K]): void;
}

export function createCommands<M extends CommandMap<M>>(): CommandRegistry<M> {
  const commands = new Map<keyof M, Command<never>>();
  const get = <K extends keyof M>(id: K) => commands.get(id) as Command<M[K]> | undefined;
  return {
    register(id, command) {
      commands.set(id, command);
      return () => {
        if (commands.get(id) === command) commands.delete(id);
      };
    },
    enabled(id) {
      const command = get(id);
      return !!command && (command.enabled?.() ?? true);
    },
    run(id, ...args) {
      const command = get(id);
      if (command) command.run(...args);
      else if (import.meta.env.DEV) console.warn(`[commands] nothing registered for ${String(id)}`);
    },
  };
}
