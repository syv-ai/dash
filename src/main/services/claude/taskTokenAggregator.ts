import * as fs from 'fs';
import { parseJsonlLine } from './jsonlParser';
import { computeCostUsd } from './claudePricing';
import { isMissing, sessionTranscriptsIn } from './taskTranscripts';
import type { ParsedSessionMessage } from '@shared/sessionTypes';
import { parseClaudeVersion } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { checkTranscriptUsage } from '@main/claudeContract/internalSchemas';

export interface TaskTokenStats {
  totalTokens: number;
  totalCostUsd: number;
}

/** A read of a task's transcripts: its totals, and whether it saw all of them. */
export interface TaskTokenRead extends TaskTokenStats {
  /** False when a transcript is there but couldn't be opened or read, for a
   *  reason that can pass (EMFILE, a sharing lock on Windows). */
  complete: boolean;
}

interface Counted {
  requestId: string | undefined;
  tokens: number;
  costUsd: number;
}

/**
 * What one transcript has yielded so far. Transcripts only grow, so a read
 * picks up at `offset`, the end of the last whole line, and the counted
 * messages carry over.
 */
interface Tally {
  ino: number;
  offset: number;
  /** The file's first bytes and the last ones read (up to `offset`), to tell
   *  a rewritten file from a grown one. */
  head: Buffer;
  edge: Buffer;
  /** Counted messages in line order, a requestId's at its last line: what
   *  a full read's last-entry-per-requestId dedupe keeps of this file alone. */
  counted: Map<string, Counted>;
  /** Unique keys for the messages without a requestId. */
  lines: number;
  /** A last line not yet ended by a newline: counted this time, read again next. */
  tail: Counted | null;
}

const PROBE_BYTES = 64;
/** How many transcript dirs keep their tallies (each task has one or two). */
const FOLDER_CAP = 32;

/**
 * Tokens and cost over every transcript of a task, with a tally per file so a
 * recompute reads only what was appended; a shrunk, replaced or rewritten file
 * is read again whole. The totals equal a full read's to the bit (see `sum`).
 */
export class TokenStatsAggregator {
  /** Per transcript dir, its files' tallies. Least recently used first. */
  private folders = new Map<string, Map<string, Tally>>();
  /** (version, model) pairs whose usage shape was checked for drift. */
  private checked = new Set<string>();
  /** Recomputes run one at a time, so two never append to one tally. */
  private queue: Promise<unknown> = Promise.resolve();

  /**
   * The totals over `sessions`' transcripts in `dirs` (taskTranscriptDirs):
   * a dir holds other tasks' sessions and the person's own, which don't count.
   * Rejects once `signal` aborts, before it opens another transcript.
   */
  aggregate(
    dirs: readonly string[],
    sessions: ReadonlySet<string>,
    signal?: AbortSignal,
  ): Promise<TaskTokenRead> {
    const run = this.queue.then(() => this.run(dirs, sessions, signal));
    this.queue = run.catch(() => {});
    return run;
  }

  private async run(
    dirs: readonly string[],
    sessions: ReadonlySet<string>,
    signal: AbortSignal | undefined,
  ): Promise<TaskTokenRead> {
    const tallies: Tally[] = [];
    let complete = true;
    for (const projectDir of new Set(dirs)) {
      const known = this.folders.get(projectDir) ?? new Map<string, Tally>();
      const { files, unlisted } = await sessionTranscriptsIn(projectDir, sessions);
      for (const { folder, err } of unlisted) {
        complete = false;
        console.warn('[taskTokenAggregator] folder left out of the total for now:', folder, err);
      }
      for (const file of files) {
        signal?.throwIfAborted();
        try {
          const tally = await this.read(file, known.get(file));
          known.set(file, tally);
          tallies.push(tally);
        } catch (err) {
          known.delete(file);
          if (isMissing(err)) continue;
          // Anything else is the file's own (too large for a string): the next
          // read would fail the same way, so it doesn't wait for one.
          const passing = isSystemError(err);
          if (passing) complete = false;
          const until = passing ? ' for now' : '';
          console.warn(
            `[taskTokenAggregator] transcript left out of the total${until}:`,
            file,
            err,
          );
        }
      }
      this.folders.delete(projectDir);
      if (known.size > 0) this.folders.set(projectDir, known);
      if (this.folders.size > FOLDER_CAP) this.folders.delete(this.folders.keys().next().value!);
    }

    return { ...sum(tallies), complete };
  }

  /** `prev` brought up to the file's end, or a fresh tally. */
  private async read(file: string, prev: Tally | undefined): Promise<Tally> {
    const handle = await fs.promises.open(file, 'r');
    try {
      const { ino, size } = await handle.stat();
      let tally = prev;
      if (
        tally &&
        (tally.ino !== ino || size < tally.offset || !(await unchanged(handle, tally)))
      ) {
        tally = undefined;
      }
      tally ??= {
        ino,
        offset: 0,
        head: Buffer.alloc(0),
        edge: Buffer.alloc(0),
        counted: new Map(),
        lines: 0,
        tail: null,
      };

      const fresh = Buffer.alloc(size - tally.offset);
      const { bytesRead } = await handle.read(fresh, 0, fresh.length, tally.offset);
      const chunk = fresh.subarray(0, bytesRead);

      // Whole lines only: a newline byte never sits inside a UTF-8 sequence,
      // so the text decodes as it does within the whole file.
      const end = chunk.lastIndexOf(0x0a) + 1;
      for (const line of chunk.subarray(0, end).toString('utf8').split('\n')) {
        const msg = this.parse(line);
        if (!msg) continue;
        const key = msg.requestId ?? `\0${tally.lines++}`;
        tally.counted.delete(key);
        tally.counted.set(key, msg);
      }
      if (end > 0) {
        const read = Buffer.concat([tally.edge, chunk.subarray(0, end)]);
        if (tally.head.length < PROBE_BYTES)
          tally.head = Buffer.from(read.subarray(0, PROBE_BYTES));
        tally.edge = Buffer.from(read.subarray(Math.max(0, read.length - PROBE_BYTES)));
      }
      tally.offset += end;
      tally.tail = this.parse(chunk.subarray(end).toString('utf8'));
      return tally;
    } finally {
      await handle.close().catch(() => {});
    }
  }

  /** A transcript line as the totals count it; null when it adds nothing. */
  private parse(line: string): Counted | null {
    const msg = parseJsonlLine(line);
    if (!msg || (!msg.requestId && !msg.usage)) return null;
    this.checkDrift(msg);
    const usage = msg.usage;
    return {
      requestId: msg.requestId,
      tokens: usage
        ? (usage.input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0) +
          (usage.output_tokens ?? 0)
        : 0,
      costUsd: usage ? computeCostUsd(usage, msg.model) : 0,
    };
  }

  /** Drift: one message per (version, model) is enough, and keeps a
   *  transcript of thousands of lines from re-checking (and re-counting) each one. */
  private checkDrift(msg: ParsedSessionMessage): void {
    const key = `${msg.version}\0${msg.model}`;
    if (msg.type !== 'assistant' || this.checked.has(key)) return;
    this.checked.add(key);
    const version = parseClaudeVersion(msg.version)?.join('.') ?? 'unknown';
    reportFindings('transcript', checkTranscriptUsage(msg.usage, msg.model), version);
  }
}

/** Whether the operating system failed the call, as against what the file holds. */
function isSystemError(err: unknown): boolean {
  return typeof (err as NodeJS.ErrnoException | null)?.syscall === 'string';
}

/** Whether the file still holds, at its start and just before `offset`, the bytes the tally read there. */
async function unchanged(handle: fs.promises.FileHandle, tally: Tally): Promise<boolean> {
  const holds = async (expected: Buffer, at: number) => {
    const buf = Buffer.alloc(expected.length);
    const { bytesRead } = await handle.read(buf, 0, buf.length, at);
    return bytesRead === buf.length && buf.equals(expected);
  };
  return (
    (await holds(tally.head, 0)) && (await holds(tally.edge, tally.offset - tally.edge.length))
  );
}

/** A tally's messages in line order, its unfinished last line last. */
function* messagesOf(tally: Tally): Generator<Counted> {
  const tailId = tally.tail?.requestId;
  for (const msg of tally.counted.values()) {
    if (tailId === undefined || msg.requestId !== tailId) yield msg;
  }
  if (tally.tail) yield tally.tail;
}

/**
 * The totals over the files in read order, as a full read computes them: a
 * full read's last-entry-per-requestId dedupe keeps each requestId's last
 * message across all files, and the cost is summed in that order (float
 * addition isn't associative, so the order is part of the result).
 */
export function sum(tallies: Tally[]): TaskTokenStats {
  const lastFile = new Map<string, number>();
  tallies.forEach((tally, i) => {
    for (const msg of messagesOf(tally)) if (msg.requestId) lastFile.set(msg.requestId, i);
  });
  let totalTokens = 0;
  let totalCostUsd = 0;
  tallies.forEach((tally, i) => {
    for (const msg of messagesOf(tally)) {
      if (msg.requestId && lastFile.get(msg.requestId) !== i) continue;
      totalTokens += msg.tokens;
      totalCostUsd += msg.costUsd;
    }
  });
  return { totalTokens, totalCostUsd };
}

const aggregator = new TokenStatsAggregator();

/** Tokens and cost over a task's sessions' transcripts (see TokenStatsAggregator). */
export function aggregateTokenStats(
  dirs: readonly string[],
  sessions: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<TaskTokenRead> {
  return aggregator.aggregate(dirs, sessions, signal);
}
