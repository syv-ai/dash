import type { SlashCommand } from '../slashCommands';

/**
 * What a session does that its transcript file doesn't hold yet: the reply
 * Claude is writing, and the subagents that run. Dash's mod in the session
 * sends it to main as updates, which main passes to the pages that show the
 * conversation; both hold it by `takeUpdate`.
 */

/** A piece of Claude's reply as it is written. */
export interface LiveBlock {
  id: number;
  kind: 'text' | 'thinking' | 'tool';
  /** A tool call's; null on the others. */
  name: string | null;
  callId: string | null;
  /** The transcript entry that has it, or follows it, once there is one: then the entry is what shows. */
  row: string | null;
  /** Of a tool call, the start of its arguments' JSON; of thinking, nothing. */
  text: string;
}

/** A block with the text from `from` on, the rest of it sent before. */
export type LiveBlockUpdate = LiveBlock & { from: number };

/** A subagent that hasn't ended. */
export interface LiveAgent {
  id: string;
  /** What the others call it, where it was given a name. */
  name: string | null;
  type: string;
  description: string;
  status: 'pending' | 'running' | 'waiting' | 'idle';
  /** Milliseconds since the epoch. */
  startedAt: number;
  /** Its latest request's input and all its output. */
  tokens: number;
}

export interface Live {
  blocks: LiveBlock[];
  agents: LiveAgent[];
}

/** Every block there is, in order, each with its new text, and every subagent. */
export interface LiveUpdate {
  blocks: LiveBlockUpdate[];
  agents: LiveAgent[];
}

/** An update as the mod posts it. */
export interface LivePost extends LiveUpdate {
  /** Another number than before says that the transcript file is about to have something new. */
  recorded: number;
  /** All that the person can run in the session, when it isn't what the last post with them said. */
  commands?: SlashCommand[];
}

export const NOTHING_LIVE: Live = { blocks: [], agents: [] };

/** `held` with an update taken in; null when text between the two was missed. An unchanged block stays the same object. */
export function takeUpdate(held: Live, { blocks, agents }: LiveUpdate): Live | null {
  const before = new Map(held.blocks.map((block) => [block.id, block]));
  const next: LiveBlock[] = [];
  for (const { from, ...sent } of blocks) {
    const old = before.get(sent.id);
    if ((old?.text.length ?? 0) < from) return null;
    if (old && !sent.text && old.text.length === from && old.row === sent.row) next.push(old);
    else next.push({ ...sent, text: (old?.text.slice(0, from) ?? '') + sent.text });
  }
  return { blocks: next, agents };
}

/** The update that gives one who holds nothing all of it. */
export const wholeOf = ({ blocks, agents }: Live): LiveUpdate => ({
  blocks: blocks.map((block) => ({ ...block, from: 0 })),
  agents,
});
