/*
 * The words and tags Claude Code writes into a message's text for what is no
 * message: a command, its output, a notification (2.1.358).
 */

const tagged = (text: string, tag: string) =>
  new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1]?.trim();

/** `text` without the tags Claude Code puts round a long paste, each on lines of its own. */
export const withoutPasteTags = (text: string) =>
  text.includes('<pasted_content ')
    ? text.replace(/\n{0,2}<\/?pasted_content id="\w+">\n?/g, '\n').replace(/^\n|\n$/g, '')
    : text;

export const isInterruption = (text: string) => text.startsWith('[Request interrupted');

/** The slash command a text says was typed, with its arguments; null for any other text. */
export function typedCommand(text: string): string | null {
  const command = tagged(text, 'command-name');
  return command ? [command, tagged(text, 'command-args')].filter(Boolean).join(' ') : null;
}

/** The shell line a text says was typed; null for any other text. */
export const typedShell = (text: string): string | null => tagged(text, 'bash-input') ?? null;

/** What a command printed, both its streams; null for a text that is no command's output. */
export function printedText(text: string): { of: 'shell' | 'command'; text: string } | null {
  if (!/^<(local-command|bash)-(stdout|stderr)>/.test(text)) return null;
  const streams = ['local-command-stdout', 'local-command-stderr', 'bash-stdout', 'bash-stderr'];
  return {
    of: text.startsWith('<bash') ? 'shell' : 'command',
    text: streams
      .map((tag) => tagged(text, tag))
      .filter(Boolean)
      .join('\n'),
  };
}

const SAYS_NOTHING = new RegExp(
  `^(?:${[
    '\\(no content\\)',
    'Cancelled',
    'No changes',
    'Closed memory',
    'Login interrupted',
    'Did not add a working directory',
    'Kept model as .{1,80}',
    'Auto-compact window .{1,80} unchanged: .{1,80}',
    '\\p{Lu}[\\p{L} ]{0,40} (?:dismissed|cancelled|panel closed)',
  ].join('|')})\\.?$`,
  'u',
);

/**
 * All that some commands print: that there was nothing, or that the person closed
 * their dialog and changed nothing. Each closes in words of its own (2.1.358).
 */
export const saysNothing = (printed: string) => SAYS_NOTHING.test(printed.trim());

interface TaskNotification {
  summary: string | undefined;
  result: string | undefined;
  /** It may name several, and need not name the call; a task's id is always there. */
  taskIds: string[];
  /** One with none tells of a task that runs: an event of it, or that it was started again. */
  status: string | undefined;
}

/** What a background task's notification says; null for any other text. */
export function taskNotification(text: string): TaskNotification | null {
  if (!text.startsWith('<task-notification>')) return null;
  // What follows is the task's own words, which may hold anything.
  const head = text.split('<summary>')[0]!;
  return {
    summary: tagged(text, 'summary'),
    result: tagged(text, 'result'),
    taskIds: [...head.matchAll(/<task-id>([^<]*)<\/task-id>/g)].map(([, id]) => id!),
    status: tagged(head, 'status'),
  };
}
