/**
 * A session's conversation as its transcript file records it: what main reads
 * from the file (`ConversationEntry`) and the rows it draws as (`toRows`).
 */

/** A text that may have been cut for its length. */
export interface CutText {
  text: string;
  /** How many characters were left out. */
  cut: number;
}

/** The most of one text the window gets: a tool can print megabytes. */
export const TEXT_LIMIT = 20_000;

export const cutText = (text: string): CutText => ({
  text: text.slice(0, TEXT_LIMIT),
  cut: Math.max(0, text.length - TEXT_LIMIT),
});

/** What a call changed in one file. */
export interface FilePatch {
  /** Null where the call is the edit itself, so its title names the file. */
  file: string | null;
  /** `+`, `-` or a space, then the line; the first of them, where there are many. */
  lines: string[];
  /** Every line it added and deleted, those left out of `lines` too. */
  add: number;
  del: number;
  /** The line of the file its first change is at. */
  at: number | null;
}

/** How a call ended; `declined` is the person's no to its prompt. */
export type CallOutcome = 'done' | 'failed' | 'declined';

/** How a background task stands, as the transcript last said: `stopped` was ended by someone, or by its session's end. */
export type TaskState = 'running' | 'done' | 'failed' | 'stopped';

/** What one line of the transcript says, in order. */
export type ConversationBlock =
  | { kind: 'you'; text: CutText; images: number }
  | { kind: 'claude'; text: CutText }
  | { kind: 'tool'; callId: string; name: string; input: ToolInput }
  | {
      kind: 'result';
      callId: string;
      outcome: CallOutcome;
      output: CutText;
      patches: FilePatch[];
      /** The background task the call only started (a subagent, a shell command). */
      taskId: string | null;
      /** What the person answered, where the call asked them. */
      answers?: Answer[];
      /** The plan as it was approved, with what the person changed in it. */
      plan?: CutText;
    }
  /** Word on a background task after its start, which draws nothing itself. */
  | { kind: 'task'; taskId: string; state: TaskState }
  /** Something that happened beside the talk; `detail` is what it holds in full. */
  | { kind: 'notice'; text: string; detail: CutText | null }
  /** What a command the person ran printed: words from one of Claude Code's own, anything from a shell's. */
  | { kind: 'output'; of: 'command' | 'shell'; text: CutText }
  /**
   * What fills the context: `/context` writes it for Claude as Markdown, beside
   * what it prints. `report` is null where that isn't in the shape Dash knows.
   */
  | { kind: 'context'; text: CutText; report: ContextReport | null };

/** One thing that takes room in the context: a tool, a memory file, a skill. */
export interface ContextItem {
  name: string;
  /** Where it comes from ("Plugin", "Project"), or what else is said of it. */
  source: string;
  tokens: string;
}

/** What one kind of thing takes. */
export interface ContextPart {
  name: string;
  tokens: string;
  /** Of all that is in the context, 0 to 100. */
  share: number;
  items: ContextItem[];
}

/** What `/context` says, the largest part first. */
export interface ContextReport {
  used: string;
  total: string;
  /** Of the window, 0 to 100. */
  share: number;
  parts: ContextPart[];
  /** What comes into the context only once Claude needs it. */
  onDemand: ContextPart[];
  free: string | null;
  /** Kept free for auto-compact. */
  buffer: string | null;
}

/** One of Claude's questions to the person, and the short name it goes by. */
export interface Question {
  name: string;
  text: string;
}

export interface Answer {
  /** The question's text. */
  question: string;
  text: string;
  /** What the person added to it. */
  note: string | null;
}

/** A tool call's arguments: the one that names it, and all of them as text. */
export interface ToolInput {
  title: string;
  /** The shell command it runs, as it was given; `text` then holds the other arguments. */
  command: CutText | null;
  text: CutText;
  /** What it asks the person, where it does. */
  questions?: Question[];
  /** The plan it asks leave for, as Markdown. */
  plan?: CutText;
}

/** One line of the transcript. One with nothing to draw is kept for its link. */
export interface ConversationEntry {
  id: string;
  /** The entry it follows. */
  parent: string | null;
  /** The API message it is part of: Claude's parallel tool calls share one. */
  message: string | null;
  /** When it was written, in epoch milliseconds. */
  at: number | null;
  blocks: ConversationBlock[];
  /** The session it was written in, where a new one began as a copy of that; only Claude's lines say so. */
  copiedFrom: string | null;
}

/** A stretch of one session's transcript, by byte offsets in its file. */
export interface ConversationPage {
  sessionId: string;
  entries: ConversationEntry[];
  /** Where the first entry's line starts; 0 when nothing is before it. */
  start: number;
  /** Where the last whole line ends. */
  end: number;
}

/** Which stretch to read: the newest, or what lies beside one already read. */
export type ConversationRange =
  | { at: 'newest' }
  | { at: 'before' | 'after'; sessionId: string; offset: number };

type Drawn = Exclude<ConversationBlock, { kind: 'result' | 'tool' | 'task' }>;
type ToolBlock = Extract<ConversationBlock, { kind: 'tool' }>;
type ToolResult = Extract<ConversationBlock, { kind: 'result' }>;

export type ConversationRow = { id: string; at: number | null } & (
  | Drawn
  /** Where the copy of another session's conversation ends, and this one's own begins. */
  | { kind: 'copied'; sessionId: string }
  /**
   * `result` is null while the tool runs, and stays null where an interrupt or
   * the session's end cut it off: `isOver` once the conversation has gone on
   * without it. The last calls of a session that ended are not known here.
   * `task` is how the background task it started stands, which outlives the
   * turn but not the session; null for a call that started none.
   */
  | (ToolBlock & { result: ToolResult | null; isOver: boolean; task: TaskState | null })
);

/**
 * The entries that are still part of the conversation. A rewind leaves what it
 * took back in the file and goes on from an earlier entry, so the conversation
 * is the chain of parents up from the last one. Two things sit beside that
 * chain and still count: the other calls of one message, and their results.
 * Where the chain leaves the entries given, it goes on in the stretch before
 * them, and what lies between is what a rewind took back.
 */
function current(entries: readonly ConversationEntry[], hasEarlier: boolean): ConversationEntry[] {
  const at = new Map(entries.map((entry, i) => [entry.id, i]));
  const chain = new Set<number>();
  for (let i = entries.length - 1; i >= 0 && !chain.has(i); ) {
    chain.add(i);
    const parent = entries[i]!.parent;
    const next = parent === null ? undefined : at.get(parent);
    if (parent !== null && next === undefined && hasEarlier) break;
    // A new root goes on from the line above it.
    i = next !== undefined && next < i ? next : i - 1;
  }
  const messages = new Set([...chain].map((i) => entries[i]!.message));
  messages.delete(null);
  const kept = entries.filter((entry, i) => chain.has(i) || messages.has(entry.message));
  const calls = new Set(
    kept.flatMap(({ blocks }) => blocks.flatMap((b) => (b.kind === 'tool' ? [b.callId] : []))),
  );
  const ids = new Set(kept.map(({ id }) => id));
  return entries.filter(
    ({ id, blocks }) =>
      ids.has(id) || blocks.some((b) => b.kind === 'result' && calls.has(b.callId)),
  );
}

/**
 * Whether an entry says the calls before it have ended: Claude writes its next
 * message only with their results in. A command the person ran (`/status`)
 * works beside a running call, so it says nothing; nor does what they added to
 * one of several calls as they let it run.
 */
const goesOn = ({ blocks }: ConversationEntry): boolean =>
  !blocks.some((b) => b.kind === 'result') &&
  blocks.some(
    (b) =>
      b.kind === 'claude' ||
      b.kind === 'tool' ||
      (b.kind === 'you' && !b.text.text.startsWith('/')),
  );

/** The conversation's rows, a tool's result with its call; `hasEarlier` when it began before `entries`. */
export function toRows(
  entries: readonly ConversationEntry[],
  hasEarlier: boolean,
): ConversationRow[] {
  const shown = current(entries, hasEarlier);
  const results = new Map<string, ToolResult>();
  for (const { blocks } of shown) {
    for (const block of blocks) if (block.kind === 'result') results.set(block.callId, block);
  }
  // Of every entry: a rewind takes back the word of a task's end, not the end.
  const tasks = new Map<string, TaskState>();
  for (const { blocks } of entries) {
    for (const block of blocks) if (block.kind === 'task') tasks.set(block.taskId, block.state);
  }
  // The same told twice: what the terminal draws, then as Markdown.
  const isRetold = (i: number) => !!shown[i + 1]?.blocks.some((b) => b.kind === 'context');
  const last = shown.filter(goesOn).at(-1);
  const isOver = ({ id, message }: ConversationEntry) =>
    last !== undefined && last.id !== id && (message === null || last.message !== message);
  const copied = shown.map(({ copiedFrom }) => copiedFrom !== null).lastIndexOf(true);
  // What the person said marks where it goes on: what follows Claude's last copied line may be copied too.
  const goesOnAt = shown.findIndex(
    ({ blocks }, i) => i > copied && blocks.some(({ kind }) => kind === 'you'),
  );
  const rowsOf = (entry: ConversationEntry, at: number) =>
    entry.blocks.flatMap((block, i): ConversationRow[] => {
      const row = { id: `${entry.id}:${i}`, at: entry.at };
      if (block.kind === 'result' || block.kind === 'task') return [];
      if (block.kind === 'output' && isRetold(at)) return [];
      if (block.kind !== 'tool') return [{ ...row, ...block }];
      const result = results.get(block.callId) ?? null;
      const task = result?.taskId ? (tasks.get(result.taskId) ?? 'running') : null;
      return [{ ...row, ...block, result, isOver: result !== null || isOver(entry), task }];
    });
  if (copied < 0) return shown.flatMap(rowsOf);
  const { id, copiedFrom } = shown[copied]!;
  const end = goesOnAt < 0 ? shown.length : goesOnAt;
  return [
    ...shown.slice(0, end).flatMap(rowsOf),
    { id: `${id}:copied`, at: null, kind: 'copied', sessionId: copiedFrom! },
    ...shown.slice(end).flatMap((entry, i) => rowsOf(entry, end + i)),
  ];
}
