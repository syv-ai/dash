import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const ledger = vi.hoisted(() => ({
  sessions: [] as { sessionId: string; transcriptPath: string | null }[],
}));
vi.mock('@main/db', () => ({ databaseService: { getTaskSessions: () => ledger.sessions } }));

import { DEFAULT_HOME } from '../claudePaths';
import {
  folderTranscripts,
  latestConversation,
  sessionsLastActiveMs,
  sessionTranscriptPath,
  taskTranscriptDirs,
} from '../taskTranscripts';

let configDir: string;
const ORIGINAL_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR;
const task = {
  id: 't1',
  path: '/repo/wt-a',
  previousPath: null,
  jobId: null,
  sessionHome: null,
  sessionId: null,
};

/** Write a session's transcript in a folder's transcript dir, last changed at `mtime` (s). */
function transcript(folder: string, sessionId: string, mtime: number): string {
  const file = path.join(DEFAULT_HOME.projectDir(folder), `${sessionId}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{}\n');
  fs.utimesSync(file, mtime, mtime);
  return file;
}

beforeEach(() => {
  configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-transcripts-'));
  process.env.CLAUDE_CONFIG_DIR = configDir;
  ledger.sessions = [];
});

afterEach(() => {
  if (ORIGINAL_CONFIG_DIR === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = ORIGINAL_CONFIG_DIR;
  fs.rmSync(configDir, { recursive: true, force: true });
});

describe("a task's transcripts", () => {
  it("are looked for in its folders' dirs and wherever a session's hooks said one is", () => {
    const moved = path.join(DEFAULT_HOME.projectDir('/repo/wt-b'), 's2.jsonl');
    expect(
      taskTranscriptDirs({ id: 't1', path: '/repo/wt-a', previousPath: '/old/wt-a' }, [
        { sessionId: 's1', transcriptPath: null },
        { sessionId: 's2', transcriptPath: moved },
      ]),
    ).toEqual(['/repo/wt-b', '/repo/wt-a', '/old/wt-a'].map((p) => DEFAULT_HOME.projectDir(p)));
  });

  it("finds the transcript of a session that entered another task's worktree", () => {
    const moved = transcript('/repo/wt-b', 's1', 100);
    ledger.sessions = [{ sessionId: 's1', transcriptPath: moved }];
    expect(sessionTranscriptPath({ ...task, sessionId: 's1' })).toBe(moved);
  });

  it("names the task's own folder for a session with no transcript yet, and nothing without a session", () => {
    expect(sessionTranscriptPath({ ...task, sessionId: 's1' })).toBe(
      path.join(DEFAULT_HOME.projectDir('/repo/wt-a'), 's1.jsonl'),
    );
    expect(sessionTranscriptPath(task)).toBeNull();
  });

  it("reads each task's last activity as its transcript's mtime, null without one", async () => {
    transcript('/repo/wt-a', 's1', 100);
    expect(
      await sessionsLastActiveMs([
        { ...task, sessionId: 's1' },
        { ...task, id: 't2', path: '/repo/wt-c', sessionId: 's2' },
        { ...task, id: 't3' },
      ]),
    ).toEqual({ t1: 100_000, t2: null, t3: null });
  });

  it("picks the task's own session that changed last, not the folder's newest transcript", () => {
    transcript('/repo/wt-a', 'own-old', 100);
    const moved = transcript('/repo/wt-b', 'own-new', 200);
    transcript('/repo/wt-a', 'someone-elses', 300);
    const sessions = [
      { sessionId: 'own-old', transcriptPath: null },
      { sessionId: 'own-new', transcriptPath: moved },
      { sessionId: 'never-took-a-turn', transcriptPath: null },
    ];
    expect(latestConversation(task, sessions)).toMatchObject({
      exists: 'yes',
      sessionId: 'own-new',
    });
    expect(
      latestConversation(task, [{ sessionId: 'never-took-a-turn', transcriptPath: null }]),
    ).toEqual({ exists: 'no' });
  });

  it("lists where each of a folder's sessions keeps its transcript, one left with only subagents too", () => {
    const dir = DEFAULT_HOME.projectDir('/repo/wt-a');
    const a = transcript('/repo/wt-a', 's1', 100);
    fs.mkdirSync(path.join(dir, 's1', 'subagents'), { recursive: true });
    fs.mkdirSync(path.join(dir, 's2', 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'notes.txt'), '');
    expect(folderTranscripts(DEFAULT_HOME, '/repo/wt-a').sort()).toEqual([
      a,
      path.join(dir, 's2.jsonl'),
    ]);
    expect(folderTranscripts(DEFAULT_HOME, '/repo/none')).toEqual([]);
  });
});
