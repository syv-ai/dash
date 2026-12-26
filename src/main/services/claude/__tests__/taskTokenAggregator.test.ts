import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  aggregateTokenStats,
  TokenStatsAggregator,
  type TaskTokenRead,
} from '../taskTokenAggregator';
import { DEFAULT_HOME } from '../claudePaths';
import { parseJsonlLine } from '../jsonlParser';
import { computeCostUsd } from '../claudePricing';
import type { ParsedSessionMessage } from '@shared/sessionTypes';

let tmpHome: string;
const ORIGINAL_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR;

beforeEach(() => {
  tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-tokens-'));
  // os.homedir() reads the one on POSIX, the other on Windows.
  vi.stubEnv('HOME', tmpHome);
  vi.stubEnv('USERPROFILE', tmpHome);
  delete process.env.CLAUDE_CONFIG_DIR;
});

afterEach(() => {
  vi.unstubAllEnvs();
  if (ORIGINAL_CONFIG_DIR === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = ORIGINAL_CONFIG_DIR;
  fs.rmSync(tmpHome, { recursive: true, force: true });
});

function writeSession(taskPath: string, sessionId: string, lines: object[]) {
  const file = path.join(DEFAULT_HOME.projectDir(taskPath), `${sessionId}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
}

/** Every session with a transcript in the folders' dirs: what a task that ran them all has recorded. */
function sessionsIn(taskPaths: string[]): string[] {
  const ids = new Set<string>();
  for (const p of taskPaths) {
    try {
      for (const name of fs.readdirSync(DEFAULT_HOME.projectDir(p))) {
        if (name.endsWith('.jsonl')) ids.add(name.slice(0, -'.jsonl'.length));
      }
    } catch {
      // No transcript dir yet.
    }
  }
  return [...ids];
}

/** A read's sessions added up, as a task's total is. */
async function summed(reading: Promise<TaskTokenRead>) {
  const { sessions, complete } = await reading;
  let totalTokens = 0;
  let totalCostUsd = 0;
  for (const read of sessions.values()) {
    totalTokens += read.totalTokens;
    totalCostUsd += read.totalCostUsd;
  }
  return { totalTokens, totalCostUsd, complete };
}

/** The totals of a task that ran every session in its folders. */
const readAll = (agg: TokenStatsAggregator, taskPaths: string[]) =>
  summed(
    agg.aggregate(
      taskPaths.map((p) => DEFAULT_HOME.projectDir(p)),
      sessionsIn(taskPaths),
    ),
  );
const aggregateAll = (taskPath: string) =>
  summed(aggregateTokenStats([DEFAULT_HOME.projectDir(taskPath)], sessionsIn([taskPath])));

function asstLine(opts: {
  uuid: string;
  requestId?: string;
  input: number;
  output: number;
  cacheRead?: number;
  model?: string;
}) {
  return {
    uuid: opts.uuid,
    type: 'assistant',
    timestamp: '2026-01-01T00:00:00Z',
    requestId: opts.requestId,
    message: {
      role: 'assistant',
      content: [],
      usage: {
        input_tokens: opts.input,
        output_tokens: opts.output,
        cache_read_input_tokens: opts.cacheRead ?? 0,
      },
      model: opts.model ?? 'claude-sonnet-4-6',
    },
  };
}

describe('aggregateTokenStats', () => {
  it('returns zeros when project dir does not exist', async () => {
    const result = await aggregateAll('/nonexistent/path');
    expect(result).toEqual({ totalTokens: 0, totalCostUsd: 0, complete: true });
  });

  it('sums tokens and cost from a single session file', async () => {
    const taskPath = '/tmp/test-task-a';
    writeSession(taskPath, 'session-1', [
      asstLine({ uuid: 'a', requestId: 'r1', input: 1000, output: 500 }),
      asstLine({ uuid: 'b', requestId: 'r2', input: 2000, output: 1000 }),
    ]);

    const result = await aggregateAll(taskPath);

    expect(result.totalTokens).toBe(4500);
    expect(result.totalCostUsd).toBeCloseTo(0.0315, 6);
  });

  it('reads a worktree task from the directory Claude Code writes under CLAUDE_CONFIG_DIR', async () => {
    const configDir = path.join(tmpHome, 'alt-claude');
    process.env.CLAUDE_CONFIG_DIR = configDir;
    // Written by hand, not via DEFAULT_HOME, so the path is an oracle: the
    // `.` of `.claude` encodes to `-` just like the `/` before it.
    const dir = path.join(configDir, 'projects', '-tmp-repo--claude-worktrees-fix-1a2b');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'session-1.jsonl'),
      JSON.stringify(asstLine({ uuid: 'a', requestId: 'r1', input: 1000, output: 500 })) + '\n',
    );

    const result = await aggregateAll('/tmp/repo/.claude/worktrees/fix-1a2b');

    expect(result.totalTokens).toBe(1500);
  });

  it('counts a request copied from another session of the task there, once', async () => {
    const taskPath = '/tmp/test-task-b';
    writeSession(taskPath, 'session-1', [
      asstLine({ uuid: 'a', requestId: 'r1', input: 1000, output: 500 }),
    ]);
    writeSession(taskPath, 'session-2', [
      {
        ...asstLine({ uuid: 'a', requestId: 'r1', input: 1000, output: 500 }),
        requestSessionId: 'session-1',
      },
      asstLine({ uuid: 'b', requestId: 'r2', input: 2000, output: 1000 }),
    ]);
    const read = async (...ids: string[]) =>
      [...(await aggregateTokenStats([DEFAULT_HOME.projectDir(taskPath)], ids)).sessions].map(
        ([id, { totalTokens }]) => [id, totalTokens],
      );

    expect(await read('session-2', 'session-1')).toEqual([
      ['session-2', 3000],
      ['session-1', 1500],
    ]);
    // Branched from a session that isn't the task's: nothing else counts it.
    expect(await read('session-2')).toEqual([['session-2', 4500]]);
    // A copy of another task's conversation: that task counts it.
    const { sessions } = await aggregateTokenStats(
      [DEFAULT_HOME.projectDir(taskPath)],
      ['session-2'],
      {
        isCopy: true,
      },
    );
    expect(sessions.get('session-2')?.totalTokens).toBe(3000);
  });

  it('uses per-message model to compute cost (mixed models)', async () => {
    const taskPath = '/tmp/test-task-c';
    writeSession(taskPath, 'session-1', [
      asstLine({
        uuid: 'a',
        requestId: 'r1',
        input: 1_000_000,
        output: 0,
        model: 'claude-opus-4-7',
      }),
      asstLine({
        uuid: 'b',
        requestId: 'r2',
        input: 1_000_000,
        output: 0,
        model: 'claude-sonnet-4-6',
      }),
    ]);

    const result = await aggregateAll(taskPath);

    expect(result.totalCostUsd).toBeCloseTo(5 + 3, 6);
  });

  it('counts subagent and workflow transcripts nested under a session', async () => {
    const taskPath = '/tmp/test-task-e';
    writeSession(taskPath, 'session-1', [
      asstLine({ uuid: 'a', requestId: 'r1', input: 1000, output: 500 }),
    ]);
    writeSession(taskPath, 'session-1/subagents/agent-abc', [
      asstLine({ uuid: 'b', requestId: 'r2', input: 2000, output: 1000 }),
    ]);
    writeSession(taskPath, 'session-1/subagents/workflows/wf_1/agent-def', [
      asstLine({ uuid: 'c', requestId: 'r3', input: 4000, output: 2000 }),
    ]);
    // Workflow journal lines have no uuid/usage and must not affect the total.
    writeSession(taskPath, 'session-1/subagents/workflows/wf_1/journal', [
      { type: 'started', key: 'v2:x', agentId: 'def' },
    ]);

    const result = await aggregateAll(taskPath);

    expect(result.totalTokens).toBe(10500);
  });

  it("counts only the given sessions in a folder several tasks share, each task's own", async () => {
    const plain = '/tmp/test-task-shared';
    writeSession(plain, 'sess-a', [
      asstLine({ uuid: 'a', requestId: 'ra', input: 100, output: 0 }),
    ]);
    writeSession(plain, 'sess-a/subagents/agent-x', [
      asstLine({ uuid: 'x', requestId: 'rx', input: 10, output: 0 }),
    ]);
    writeSession(plain, 'sess-b', [
      asstLine({ uuid: 'b', requestId: 'rb', input: 2000, output: 0 }),
    ]);
    writeSession(plain, 'sess-c', [
      asstLine({ uuid: 'c', requestId: 'rc', input: 30000, output: 0 }),
    ]);
    const agg = new TokenStatsAggregator();
    const read = (...ids: string[]) => summed(agg.aggregate([DEFAULT_HOME.projectDir(plain)], ids));

    expect((await read('sess-a')).totalTokens).toBe(110);
    expect((await read('sess-b')).totalTokens).toBe(2000);
    expect((await read('sess-c', 'gone')).totalTokens).toBe(30000);
    expect(await read()).toEqual({ totalTokens: 0, totalCostUsd: 0, complete: true });
    // Every session, after the narrower reads kept every tally.
    expect((await readAll(agg, [plain])).totalTokens).toBe(32110);
  });

  it("counts a session whose transcript moved to another task's folder, and nothing else there", async () => {
    writeSession('/tmp/test-task-own', 'sess-early', [
      asstLine({ uuid: 'a', requestId: 'ra', input: 100, output: 0 }),
    ]);
    // The task's session entered another task's worktree: Claude Code keeps
    // its transcript in that folder's dir from then on, beside that task's.
    writeSession('/tmp/test-task-other', 'sess-moved', [
      asstLine({ uuid: 'b', requestId: 'rb', input: 2000, output: 0 }),
    ]);
    writeSession('/tmp/test-task-other', 'sess-theirs', [
      asstLine({ uuid: 'c', requestId: 'rc', input: 30000, output: 0 }),
    ]);
    const dirs = ['/tmp/test-task-own', '/tmp/test-task-other'].map((p) =>
      DEFAULT_HOME.projectDir(p),
    );

    const own = await summed(aggregateTokenStats(dirs, ['sess-early', 'sess-moved']));

    expect(own.totalTokens).toBe(2100);
  });

  it("skips a session's files that are no transcripts", async () => {
    const taskPath = '/tmp/test-task-d';
    writeSession(taskPath, 'session-1', [
      asstLine({ uuid: 'a', requestId: 'r1', input: 1000, output: 500 }),
    ]);
    const own = path.join(DEFAULT_HOME.projectDir(taskPath), 'session-1');
    fs.mkdirSync(own);
    const line = asstLine({ uuid: 'b', requestId: 'r2', input: 1, output: 1 });
    fs.writeFileSync(path.join(own, 'notes.txt'), JSON.stringify(line) + '\n');

    const result = await aggregateAll(taskPath);
    expect(result.totalTokens).toBe(1500);
  });
});

/**
 * The full read the incremental tally replaces, kept as the oracle: every
 * transcript read and parsed whole, deduplicated by requestId and summed in
 * order, session by session.
 */
async function fullRead(paths: string[]) {
  const bySession = new Map<string, ParsedSessionMessage[]>();
  for (const p of new Set(paths)) {
    const dir = DEFAULT_HOME.projectDir(p);
    let entries: string[];
    try {
      entries = await fs.promises.readdir(dir, { recursive: true });
    } catch {
      continue;
    }
    for (const entry of entries.filter((e) => e.endsWith('.jsonl'))) {
      const session = entry.split(path.sep)[0]!.replace(/\.jsonl$/, '');
      const messages = bySession.get(session) ?? [];
      bySession.set(session, messages);
      const data = await fs.promises.readFile(path.join(dir, entry), 'utf8');
      for (const line of data.split('\n')) {
        const parsed = parseJsonlLine(line);
        if (parsed) messages.push(parsed);
      }
    }
  }
  let totalTokens = 0;
  let totalCostUsd = 0;
  for (const messages of bySession.values()) {
    // Claude Code streams several entries per request, one requestId on each;
    // only the last has the final counts.
    const last = new Map(messages.map((m) => [m.requestId, m]));
    let cost = 0;
    for (const m of messages) {
      if (!m.usage || (m.requestId && last.get(m.requestId) !== m)) continue;
      const { input_tokens, cache_read_input_tokens, output_tokens } = m.usage;
      totalTokens += (input_tokens ?? 0) + (cache_read_input_tokens ?? 0) + (output_tokens ?? 0);
      cost += computeCostUsd(m.usage, m.model);
    }
    totalCostUsd += cost;
  }
  return { totalTokens, totalCostUsd, complete: true };
}

describe('TokenStatsAggregator, read on as transcripts grow', () => {
  const MODELS = ['claude-sonnet-4-6', 'claude-opus-4-7', 'claude-haiku-4-5', undefined];
  /** A transcript's worth of lines: streamed requests repeating a requestId,
   *  user lines, a line with usage but no requestId, and a broken one. */
  function transcript(prefix: string, n: number, seed = 1): string {
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      if (i % 5 === 0)
        out.push(
          JSON.stringify({
            uuid: `${prefix}u${i}`,
            type: 'user',
            message: { role: 'user', content: 'hé ✓' },
          }),
        );
      else if (i % 17 === 0) out.push('{"broken": ');
      else
        out.push(
          JSON.stringify(
            asstLine({
              uuid: `${prefix}a${i}`,
              // Some requestIds recur in the other transcripts too.
              requestId: i % 13 === 0 ? undefined : `r${Math.floor(i / 3) % 40}`,
              input: (i * 7 * seed) % 1013,
              output: (i * 31) % 4099,
              cacheRead: (i * 101) % 70001,
              model: MODELS[i % MODELS.length],
            }),
          ),
        );
    }
    return out.join('\n') + '\n';
  }

  /** Appends `text` to the file in uneven slices, lines cut anywhere, checking each step. */
  async function growAndCheck(
    agg: TokenStatsAggregator,
    paths: string[],
    file: string,
    text: string,
  ) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const bytes = Buffer.from(text);
    for (let at = 0, step = 1; at < bytes.length; step++) {
      const next = Math.min(bytes.length, at + ((step * 977) % 3001) + 1);
      fs.appendFileSync(file, bytes.subarray(at, next));
      at = next;
      expect(await readAll(agg, paths)).toEqual(await fullRead(paths));
    }
  }

  it('equals a full read after every append, across files and both task paths', async () => {
    const paths = ['/tmp/test-task-grow', '/tmp/test-task-grow-old'];
    const agg = new TokenStatsAggregator();
    const [now, old] = paths.map((p) => DEFAULT_HOME.projectDir(p)) as [string, string];
    await growAndCheck(agg, paths, path.join(old, 's0.jsonl'), transcript('o', 60));
    await growAndCheck(agg, paths, path.join(now, 's1.jsonl'), transcript('a', 120));
    await growAndCheck(
      agg,
      paths,
      path.join(now, 's1/subagents/agent-x.jsonl'),
      transcript('b', 80),
    );
    await growAndCheck(agg, paths, path.join(now, 's1.jsonl'), transcript('c', 90));

    const totals = await readAll(agg, paths);
    expect(totals.totalTokens).toBeGreaterThan(0);
    // Bit for bit, not close to: the cost is summed in the full read's order.
    expect(totals.totalCostUsd).toBe((await fullRead(paths)).totalCostUsd);
    expect(await readAll(new TokenStatsAggregator(), paths)).toEqual(totals);
  });

  it('reads a file again whole when it shrinks, is rewritten or replaced', async () => {
    const paths = ['/tmp/test-task-rewrite'];
    const file = path.join(DEFAULT_HOME.projectDir(paths[0]!), 's1.jsonl');
    const agg = new TokenStatsAggregator();
    await growAndCheck(agg, paths, file, transcript('a', 50));

    fs.writeFileSync(file, transcript('b', 10));
    expect(await readAll(agg, paths)).toEqual(await fullRead(paths));

    // Rewritten in place to more bytes than were read: the tokens differ
    // from the first line on, so reading on from the old offset would be wrong.
    fs.writeFileSync(file, transcript('b', 40, 3));
    expect(await readAll(agg, paths)).toEqual(await fullRead(paths));

    // Replaced by another file (a rename over it), larger than before.
    fs.writeFileSync(`${file}.tmp`, transcript('d', 70));
    fs.renameSync(`${file}.tmp`, file);
    expect(await readAll(agg, paths)).toEqual(await fullRead(paths));
  });

  it('counts a last line without its newline, and once it gets one', async () => {
    const paths = ['/tmp/test-task-tail'];
    const file = path.join(DEFAULT_HOME.projectDir(paths[0]!), 's1.jsonl');
    const agg = new TokenStatsAggregator();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const line = (uuid: string, requestId: string, input: number) =>
      JSON.stringify(asstLine({ uuid, requestId, input, output: 1 }));
    // The unfinished line repeats r1's requestId, so it stands in for the first.
    fs.writeFileSync(
      file,
      `${line('a', 'r1', 10)}\n${line('b', 'r2', 20)}\n${line('c', 'r1', 40)}`,
    );
    expect(await readAll(agg, paths)).toEqual({ ...(await fullRead(paths)), totalTokens: 62 });
    fs.appendFileSync(file, `\n${line('d', 'r3', 80)}`);
    expect(await readAll(agg, paths)).toEqual({ ...(await fullRead(paths)), totalTokens: 143 });
  });

  it('leaves out a session whose transcript was deleted', async () => {
    const paths = ['/tmp/test-task-delete'];
    const dir = DEFAULT_HOME.projectDir(paths[0]!);
    const agg = new TokenStatsAggregator();
    await growAndCheck(agg, paths, path.join(dir, 's1.jsonl'), transcript('a', 40));
    await growAndCheck(agg, paths, path.join(dir, 's2.jsonl'), transcript('b', 40));
    fs.rmSync(path.join(dir, 's1.jsonl'));
    expect(await readAll(agg, paths)).toEqual(await fullRead(paths));
  });

  it('keeps concurrent recomputes of one task from counting an append twice', async () => {
    const paths = ['/tmp/test-task-concurrent'];
    const file = path.join(DEFAULT_HOME.projectDir(paths[0]!), 's1.jsonl');
    const agg = new TokenStatsAggregator();
    await growAndCheck(agg, paths, file, transcript('a', 30));
    fs.appendFileSync(file, transcript('b', 30));
    const [x, y] = await Promise.all([readAll(agg, paths), readAll(agg, paths)]);
    const full = await fullRead(paths);
    expect(x).toEqual(full);
    expect(y).toEqual(full);
  });
});
