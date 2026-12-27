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

const bare = (text: string) => text.replace(/\s/g, '');

/** The call that waits whose command `lines` start with, and the lines after it; null where the conversation has none. */
function givenIn(
  lines: readonly string[],
  page: ConversationPage | null | undefined,
): { command: string; notes: string[] } | null {
  const shown = bare(lines.join(''));
  const blocks = (page?.entries ?? []).flatMap((entry) => entry.blocks);
  // One that ended may be how this one starts, and the rest would read as said of it.
  const ended = new Set(blocks.flatMap((b) => (b.kind === 'result' ? [b.callId] : [])));
  const given = blocks
    .flatMap((b) => (b.kind === 'tool' && !ended.has(b.callId) && b.input.command) || [])
    .filter(({ text, cut }) => !cut && shown.startsWith(bare(text)))
    .at(-1);
  if (!given) return null;
  const { length } = bare(given.text);
  let seen = 0;
  const end = lines.findIndex((line) => (seen += bare(line).length) >= length) + 1;
  return seen === length ? { command: given.text, notes: lines.slice(end) } : null;
}

/**
 * The command a prompt's lines hold, as Claude gave it, and what Claude Code
 * adds under it: the screen breaks long lines and marks no end of the command.
 * All of the lines are the command where the conversation has no such call (a
 * subagent's are not in it). The line over them is Claude's reason, unless the
 * call shows it to be how the command starts.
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
