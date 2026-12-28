import { typeIntoTerminal } from './typeIntoTerminal';

/** Puts `text`, unsent, where the task's session takes it; false leaves it to the terminal. */
type TaskTyper = (taskId: string, text: string) => boolean;

let typer: TaskTyper | null = null;

/** What shows a session in its terminal's place takes the text meant for it; null gives it back to the terminal. */
export function setTaskTyper(next: TaskTyper | null): void {
  typer = next;
}

/**
 * Open the task and put `text` in its session's message box, unsent, for the user
 * to review and send. False when its terminal can't take it (`typeIntoTerminal`).
 */
export async function typeIntoTask(taskId: string, text: string): Promise<boolean> {
  return typer?.(taskId, text) || typeIntoTerminal(taskId, text);
}
