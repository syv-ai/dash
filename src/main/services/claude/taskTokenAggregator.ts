import * as fs from 'fs';
import { parseJsonlLine } from './jsonlParser';
import { computeCostUsd } from './claudePricing';
import { isMissing, sessionTranscriptsIn } from './taskTranscripts';
import type { SessionTokenRead } from '@main/db';
import { caught } from '@shared/caught';
import type { ParsedSessionMessage } from '@shared/sessionTypes';
import type { TaskTokenTotals } from '@shared/tokenStats';
import { parseClaudeVersion } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { checkTranscriptUsage } from '@main/claudeContract/internalSchemas';

/** A read of a task's transcripts, and whether it saw all of them. */
export interface TaskTokenRead {
  /** By session id. One with no transcript to read, or one that can't be read
   *  now (see `complete`), is left out: its totals are unknown, not zero. */
  sessions: Map<string, SessionTokenRead>;
  /** False when a transcript is there but couldn't be opened or read, for a
   *  reason that can pass (EMFILE, a sharing lock on Windows). */
  complete: boolean;
}

interface Counted {
  requestId: string | undefined;
  /** The session that made the request, on a line copied from it. */
  requestSessionId: string | undefined;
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

/** What a read found of one session. */
interface Found {
  tallies: Tally[];
  main: boolean;
  /** A transcript can't be read, now (it may be on the next read) or ever. */
  unread: 'now' | 'ever' | null;
}

const PROBE_BYTES = 64;
/** How many transcript dirs keep their tallies (each task has one or two). */
const FOLDER_CAP = 32;

/**
 * Tokens and cost over every transcript of a task, with a tally per file so a
 * recompute reads only what was appended; a shrunk, replaced or rewritten file
 * is read again whole. The totals equal a full read's to the bit.
 */
export class TokenStatsAggregator {
  /** Per transcript dir, its files' tallies. Least recently used first. */
  private folders = new Map<string, Map<string, Tally>>();
  /** The kinds of message checked for drift (checkDrift). */
  private checked = new Set<string>();
  /** Recomputes run one at a time, so two never append to one tally. */
  private queue: Promise<unknown> = Promise.resolve();

  /**
   * The totals of each of `sessions` over its transcripts in `dirs`
   * (taskTranscriptDirs): a dir holds other tasks' sessions and the person's
   * own, which don't count. `isCopy`: the task's conversation began as a copy
   * of another task's, so every request copied into it counts there.
   * Rejects once `signal` aborts, before it opens another transcript.
   */
  aggregate(
    dirs: readonly string[],
    sessions: readonly string[],
    { signal, isCopy = false }: { signal?: AbortSignal; isCopy?: boolean } = {},
  ): Promise<TaskTokenRead> {
    const run = this.queue.then(() => this.run(dirs, sessions, signal, isCopy));
    this.queue = Promise.allSettled([run]);
    return run;
  }

  private async run(
    dirs: readonly string[],
    sessions: readonly string[],
    signal: AbortSignal | undefined,
    fromAnotherTask: boolean,
  ): Promise<TaskTokenRead> {
    const found = new Map<string, Found>(
      sessions.map((id) => [id, { tallies: [], main: false, unread: null }]),
    );
    for (const projectDir of new Set(dirs)) {
      const known = this.folders.get(projectDir) ?? new Map<string, Tally>();
      for (const [sessionId, session] of found) {
        const { main, nested, unlisted } = await sessionTranscriptsIn(projectDir, sessionId);
        if (unlisted) {
          session.unread = 'now';
          caught(
            'tokenStats.listTranscripts',
            unlisted.err,
            `${unlisted.folder} is left out of the total for now`,
          );
        }
        for (const file of [main, ...nested]) {
          signal?.throwIfAborted();
          try {
            const tally = await this.read(file, known.get(file));
            known.set(file, tally);
            session.tallies.push(tally);
            if (file === main) session.main = true;
          } catch (err) {
            known.delete(file);
            if (isMissing(err)) continue;
            // Anything else is the file's own (too large for a string): the next
            // read would fail the same way, so it doesn't wait for one.
            const passing = isSystemError(err);
            session.unread = passing ? 'now' : (session.unread ?? 'ever');
            const until = passing ? ' for now' : '';
            caught('tokenStats.readTranscript', err, `${file} is left out of the total${until}`);
          }
        }
      }
      this.folders.delete(projectDir);
      if (known.size > 0) this.folders.set(projectDir, known);
      if (this.folders.size > FOLDER_CAP) this.folders.delete(this.folders.keys().next().value!);
    }

    const reads = new Map<string, SessionTokenRead>();
    let complete = true;
    for (const [id, { tallies, main, unread }] of found) {
      if (unread === 'now') {
        complete = false;
      } else if (tallies.length > 0) {
        const isCopy = ({ requestSessionId: from }: Counted) =>
          from !== undefined && from !== id && (fromAnotherTask || found.has(from));
        reads.set(id, { ...sum(tallies, isCopy), whole: main && unread === null });
      }
    }
    return { sessions: reads, complete };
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
      await handle.close().catch((err: unknown) => caught('tokenStats.closeTranscript', err));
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
      requestSessionId: msg.requestSessionId,
      tokens: usage
        ? (usage.input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0) +
          (usage.output_tokens ?? 0)
        : 0,
      costUsd: usage ? computeCostUsd(usage, msg.model) : 0,
    };
  }

  /** Drift: one message per (version, model), copied or not, is enough, and keeps a
   *  transcript of thousands of lines from re-checking (and re-counting) each one. */
  private checkDrift(msg: ParsedSessionMessage): void {
    const key = `${msg.version}\0${msg.model}\0${typeof msg.requestSessionId}`;
    if (msg.type !== 'assistant' || this.checked.has(key)) return;
    this.checked.add(key);
    const version = parseClaudeVersion(msg.version)?.join('.') ?? 'unknown';
    const findings = checkTranscriptUsage(msg.usage, msg.model, msg.requestSessionId);
    reportFindings('transcript', findings, version);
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
 * One session's totals over its files, in read order. Its files share
 * requests, each counted once, at its last message. A request copied from
 * another of the task's sessions counts there: the line itself says so, so the
 * answer holds whichever transcripts are gone or can't be read this time, as
 * long as the task knew of both sessions when it first read either.
 */
function sum(tallies: readonly Tally[], isCopy: (msg: Counted) => boolean): TaskTokenTotals {
  const lastIn = new Map<string, Tally>();
  for (const tally of tallies) {
    for (const msg of messagesOf(tally)) if (msg.requestId) lastIn.set(msg.requestId, tally);
  }
  let totalTokens = 0;
  let totalCostUsd = 0;
  for (const tally of tallies) {
    for (const msg of messagesOf(tally)) {
      if (isCopy(msg) || (msg.requestId && lastIn.get(msg.requestId) !== tally)) continue;
      totalTokens += msg.tokens;
      totalCostUsd += msg.costUsd;
    }
  }
  return { totalTokens, totalCostUsd };
}

const aggregator = new TokenStatsAggregator();

/** Tokens and cost over a task's sessions' transcripts (see TokenStatsAggregator). */
export function aggregateTokenStats(
  dirs: readonly string[],
  sessions: readonly string[],
  options?: { signal?: AbortSignal; isCopy?: boolean },
): Promise<TaskTokenRead> {
  return aggregator.aggregate(dirs, sessions, options);
}
