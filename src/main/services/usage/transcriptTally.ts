import * as fs from 'fs';
import * as path from 'path';
import { createInterface } from 'readline';
// Types only: this runs in a thread, where main's path aliases aren't installed.
import type { TokenSplit } from '@shared/usageHistory';

/** What was counted of one local day, its tokens by model. */
export interface DayTally {
  messages: number;
  sessions: number;
  models: Record<string, TokenSplit>;
}

/** By the time (ms) a local day begins. */
export type Tallies = Map<number, DayTally>;

/** The lines Claude Code counts as messages for its own stats (2.1.358: these add up to its figures exactly). */
const MESSAGES = new Set(['user', 'assistant', 'attachment', 'system']);
/** A quick look at a line before it is parsed: most of a transcript's bytes are in others. */
const MAY_COUNT = /"type":"(?:user|assistant|attachment|system)"/;

interface Line {
  type?: string;
  timestamp?: string;
  message?: {
    id?: string;
    model?: string;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
    };
  };
}

function parsed(text: string): Line | null {
  if (!MAY_COUNT.test(text)) return null;
  try {
    return JSON.parse(text) as Line;
  } catch {
    // The line a session is writing right now.
    return null;
  }
}

/**
 * Counts what every transcript under `projectsDir` says from `since` (ms) on, as
 * Claude Code counts it: a subagent's transcript has tokens, but no messages or
 * session of the person's.
 */
export async function tallyTranscripts(projectsDir: string, since: number): Promise<Tallies> {
  const tallies: Tallies = new Map();
  const dayOf = (time: number) => {
    const begins = new Date(time).setHours(0, 0, 0, 0);
    const day = tallies.get(begins) ?? { messages: 0, sessions: 0, models: {} };
    tallies.set(begins, day);
    return day;
  };
  for (const file of await transcriptsIn(projectsDir, since)) {
    const isSubagent = file.split(path.sep).includes('subagents');
    const counted = new Set<string>();
    let hasBegun = false;
    for await (const text of linesOf(file)) {
      const line = parsed(text);
      const time = Date.parse(line?.timestamp ?? '');
      if (!line?.type || !MESSAGES.has(line.type) || Number.isNaN(time)) continue;
      const isFirst = !hasBegun;
      hasBegun = true;
      if (time < since) continue;
      const day = dayOf(time);
      if (!isSubagent) {
        day.messages++;
        if (isFirst) day.sessions++;
      }
      const { id = '', model, usage } = line.message ?? {};
      // Each part of a reply is a line of its own, with the usage of the whole.
      if (line.type !== 'assistant' || !model || !usage || counted.has(id)) continue;
      counted.add(id);
      const split = (day.models[model] ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
      split.input += usage.input_tokens ?? 0;
      split.output += usage.output_tokens ?? 0;
      split.cacheRead += usage.cache_read_input_tokens ?? 0;
      split.cacheWrite += usage.cache_creation_input_tokens ?? 0;
    }
  }
  return tallies;
}

const isGone = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';

/** The transcripts written to since then; one removed meanwhile is left out. */
async function transcriptsIn(dir: string, since: number): Promise<string[]> {
  const names = await fs.promises.readdir(dir, { recursive: true }).catch((err: unknown) => {
    if (isGone(err)) return [];
    throw err;
  });
  const files = names.filter((name) => name.endsWith('.jsonl')).map((name) => path.join(dir, name));
  const recent: string[] = [];
  for (const file of files) {
    const stat = await fs.promises.stat(file).catch((err: unknown) => {
      if (isGone(err)) return null;
      throw err;
    });
    if (stat && stat.mtimeMs >= since) recent.push(file);
  }
  return recent;
}

async function* linesOf(file: string): AsyncGenerator<string> {
  try {
    yield* createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  } catch (err) {
    if (!isGone(err)) throw err;
  }
}
