/** A task that runs in the background, as a row of Claude Code's own list says it. */
export interface BackgroundTask {
  /** The key of the panel's option for it. */
  key: string;
  /** The option's whole label. */
  label: string;
  /** What kind it is ("Shell"). */
  type: string;
  /** Its command, or what it is for. */
  name: string;
  /** Whether that is all of the name: a long one is cut off. */
  isWhole: boolean;
  /** How it stands, in Claude Code's words ("running"). */
  state: string;
  /** What else is said of it: a subagent's model. */
  about: string | null;
}

const onOneLine = (words: string) => words.trim().split(/\s+/).join(' ');

/** Whether a task's row is surely the one of what goes by `words`: its command, or what it is for. */
export function isNamed({ name, isWhole }: BackgroundTask, words: string): boolean {
  const wanted = onOneLine(words);
  if (!wanted || !name) return false;
  return isWhole ? name === wanted : wanted.startsWith(name.replace(/…$/, ''));
}
