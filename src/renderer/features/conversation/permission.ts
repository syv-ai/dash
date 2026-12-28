import {
  FilePen,
  FilePlus,
  FileText,
  Globe,
  ListChecks,
  ShieldQuestion,
  Terminal,
  type LucideIcon,
} from 'lucide-react';
import type { AskedLeave } from '@shared/conversation/panel';
import type { ConversationPage } from '@shared/conversation/transcript';

interface Look {
  icon: LucideIcon;
  /** In a few words; Claude Code's own where this has none. */
  question?: string;
}

const LOOKS: Readonly<Record<AskedLeave['to'], Look>> = {
  run: { icon: Terminal, question: 'Run this command?' },
  edit: { icon: FilePen, question: 'Edit' },
  create: { icon: FilePlus, question: 'Create' },
  overwrite: { icon: FilePen, question: 'Overwrite' },
  read: { icon: FileText, question: 'Read this file?' },
  fetch: { icon: Globe, question: 'Fetch this page?' },
  plan: { icon: ListChecks },
  other: { icon: ShieldQuestion },
};

/** How a prompt for a permission is headed. */
export function headOf({ to, file, question }: AskedLeave): { icon: LucideIcon; question: string } {
  const look = LOOKS[to];
  const asked = file ? `${look.question} ${file}?` : (look.question ?? question ?? '');
  return { icon: look.icon, question: asked };
}

/** Claude Code breaks a line its screen has no room for; the mark of a quote before it takes two of the 300 columns. */
const SCREEN_ROOM = 298;
/**
 * What Claude Code says of a command under it, which nothing on screen sets apart
 * from the command itself. Only a sentence no shell would do anything with counts.
 */
const NO_SHELL = /^\p{Lu}(?:[^;&|<>()`$\\]|\$ |\( \))*$/u;
const SAID_OF_COMMAND =
  /\b(?:can't (?:all )?be checked before it runs|requires? (?:explicit |manual )?approval)\.?$/;

const isSaidOfCommand = (line: string) => NO_SHELL.test(line) && SAID_OF_COMMAND.test(line);

/** How many of `lines` show `command`, word for word but for where the screen breaks a line; null where they show another. */
function linesOf(command: string, lines: readonly string[]): number | null {
  let taken = 0;
  for (const whole of command.split('\n')) {
    let left = whole.trimEnd();
    for (;;) {
      const line = lines[taken++]?.trimEnd();
      if (line === undefined || !left.startsWith(line)) return null;
      left = left.slice(line.length);
      if (!left) break;
      const [next = ''] = left.trimStart().split(/\s/);
      if (line.length + 1 + next.length <= SCREEN_ROOM) return null;
      // The space it was broken at is on either line or on none.
      if (!lines[taken]?.startsWith(' ')) left = left.trimStart();
    }
  }
  return taken;
}

/** The call that waits whose command `lines` show, and what is said of it after; null where the conversation has none. */
function givenIn(
  lines: readonly string[],
  page: ConversationPage | null | undefined,
): { command: string; notes: string[] } | null {
  const blocks = (page?.entries ?? []).flatMap((entry) => entry.blocks);
  const ended = new Set(blocks.flatMap((b) => (b.kind === 'result' ? [b.callId] : [])));
  for (const block of [...blocks].reverse()) {
    if (block.kind !== 'tool' || ended.has(block.callId)) continue;
    const { command } = block.input;
    const taken = command && !command.cut ? linesOf(command.text, lines) : null;
    if (taken === null) continue;
    const notes = lines.slice(taken);
    // Anything else after it is more of a command, so another one is asked about.
    if (notes.every(isSaidOfCommand)) return { command: command!.text, notes };
  }
  return null;
}

/**
 * The command a prompt's lines hold, as Claude gave it, and what Claude Code
 * adds under it: the screen breaks long lines and marks no end of the command.
 * All of the lines are the command, as they stand on screen, unless a call that
 * waits shows just these: it may be a subagent's, whose calls are not in the
 * conversation. The line over them is Claude's reason, unless the call shows it
 * to be how the command starts.
 */
export function askedCommand(
  reason: string | null,
  lines: readonly string[],
  page: ConversationPage | null | undefined,
): { reason: string | null; command: string; notes: string[] } {
  const given = givenIn(lines, page);
  if (given) return { reason, ...given };
  const whole = reason === null ? null : givenIn([reason, ...lines], page);
  return whole ? { reason: null, ...whole } : { reason, command: lines.join('\n'), notes: [] };
}
