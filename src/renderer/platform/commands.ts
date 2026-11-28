import type { Unsubscribe } from './bus';

/**
 * Commands by id: what a key binding runs when the code that can run it is
 * not a store (a panel's imperative handle, a dialog's local state). The
 * keymap module runs them; whoever owns the work registers it (a view does
 * so with `useCommand`). One owner per id: the latest registration wins, and
 * its unregister only removes itself.
 */
export interface Command {
  run(arg?: string): void;
  /** Whether it would do anything now (Escape asks before it closes); default yes. */
  enabled?(): boolean;
}

const commands = new Map<string, Command>();

export function registerCommand(id: string, command: Command): Unsubscribe {
  commands.set(id, command);
  return () => {
    if (commands.get(id) === command) commands.delete(id);
  };
}

/** Whether `id` is registered and enabled. */
export function commandEnabled(id: string): boolean {
  const command = commands.get(id);
  return !!command && (command.enabled?.() ?? true);
}

/** Run `id` if it is registered; nothing otherwise. */
export function runCommand(id: string, arg?: string): void {
  commands.get(id)?.run(arg);
}
