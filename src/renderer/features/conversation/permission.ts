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
import type { ConversationPage } from '@shared/conversation/transcript';
import type { Panel, PanelItem } from '@shared/conversation/panel';
import { aroundOptions, wordsOf } from './panelBody';

/** What Claude asks leave for, in a few words, and what there is to judge it by. */
export interface Permission {
  icon: LucideIcon;
  question: string;
  /** What it is about, or what Claude says it is for. */
  about: string | null;
  /** The lines that hold a shell command, with what Claude Code has to say of it under it. */
  command: string[] | null;
  /** The plan, as Markdown. */
  plan: string | null;
  items: PanelItem[];
}

const HEAD = /^Permission Required: /;
/** Claude Code's question where it says no more than that it asks. */
const PLAIN_QUESTION = /^(?:Do you want|Would you like) to proceed\?$/;
const FILE_QUESTION = /^Do you want to (make this edit to|create|overwrite) (.+)\?$/;
const FILE_VERBS: Readonly<Record<string, [verb: string, icon: LucideIcon]>> = {
  'make this edit to': ['Edit', FilePen],
  create: ['Create', FilePlus],
  overwrite: ['Overwrite', FilePen],
};
/** Said of a command Claude gave no reason for. */
const NO_REASON = 'Run shell command';

/** A prompt for a permission, read for its question; null for any other panel. One of a kind not known here keeps all its words. */
export function permissionOf(panel: Panel): Permission | null {
  if (!HEAD.test(panel.title)) return null;
  const what = panel.title.replace(HEAD, '');
  const { before } = aroundOptions(panel);
  const last = before.at(-1);
  const asked = last?.kind === 'text' && last.text.endsWith('?') ? last.text : null;
  const items = asked ? before.slice(0, -1) : before;
  const texts = items.flatMap((item) => wordsOf(item) ?? []);
  const base = { about: null, command: null, plan: null, items: [] };
  const [, does = '', name] = FILE_QUESTION.exec(asked ?? '') ?? [];
  const [verb, icon] = FILE_VERBS[does] ?? [];
  if (verb && icon) {
    const [path] = texts;
    const isNamed = path === undefined || path === name;
    const rest = items.filter((item) => !(item.kind === 'text' && item.text === path));
    return {
      ...base,
      icon,
      question: `${verb} ${name}?`,
      about: isNamed ? null : path,
      items: rest,
    };
  }
  if (/^(?:Bash|PowerShell) command$/.test(what) && texts.length > 1) {
    const [reason, ...command] = texts;
    const about = reason === NO_REASON ? null : reason!;
    return { ...base, icon: Terminal, question: 'Run this command?', about, command };
  }
  const read = what === 'Read file' && /^Read\((.+)\)$/.exec(texts[0] ?? '')?.[1];
  if (read) {
    return {
      ...base,
      icon: FileText,
      question: 'Read this file?',
      about: read,
      items: items.slice(1),
    };
  }
  if (what === 'Fetch') {
    const facts = texts.slice(1).map((text): PanelItem => ({ kind: 'text', text }));
    const about = texts[0] ?? null;
    return { ...base, icon: Globe, question: 'Fetch this page?', about, items: facts };
  }
  if (what === 'Ready to code?') {
    const plan = texts
      .filter((text) => text !== "Here is Claude's plan:")
      .map((text) =>
        text.replace(/^heading level ([1-6]): /, (_, level: string) => `${'#'.repeat(+level)} `),
      );
    return { ...base, icon: ListChecks, question: what, plan: plan.join('\n') };
  }
  const isPlain = !asked || PLAIN_QUESTION.test(asked);
  return isPlain
    ? { ...base, icon: ShieldQuestion, question: what, items: before }
    : { ...base, icon: ShieldQuestion, question: asked, about: what, items };
}

const bare = (text: string) => text.replace(/\s/g, '');

/**
 * The command a prompt's lines hold, as Claude gave it, and what Claude Code
 * adds under it: the screen breaks long lines and marks no end of the command.
 * All of the lines are the command where the conversation has no such call (a
 * subagent's are not in it).
 */
export function askedCommand(
  lines: readonly string[],
  page: ConversationPage | null | undefined,
): { command: string; notes: string[] } {
  const shown = bare(lines.join(''));
  const blocks = (page?.entries ?? []).flatMap((entry) => entry.blocks);
  // One that ended may be how this one starts, and the rest would read as said of it.
  const ended = new Set(blocks.flatMap((b) => (b.kind === 'result' ? [b.callId] : [])));
  const given = blocks
    .flatMap((b) => (b.kind === 'tool' && !ended.has(b.callId) && b.input.command) || [])
    .filter(({ text, cut }) => !cut && shown.startsWith(bare(text)))
    .at(-1);
  if (!given) return { command: lines.join('\n'), notes: [] };
  const { length } = bare(given.text);
  let seen = 0;
  const end = lines.findIndex((line) => (seen += bare(line).length) >= length) + 1;
  return seen === length
    ? { command: given.text, notes: lines.slice(end) }
    : { command: lines.join('\n'), notes: [] };
}
