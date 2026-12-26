import { beforeEach, describe, expect, it, vi } from 'vitest';

const noted = vi.hoisted(() => [] as Array<[string, string, string?]>);
vi.mock('@main/services/claude', () => ({ tokenStatsService: { recomputeForTask: vi.fn() } }));
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: {
    getOwedCopy: () => null,
    noteTaskSession: (taskId: string, sessionId: string, transcriptPath?: string) => {
      if (taskId === 'gone') throw new Error('FOREIGN KEY constraint failed');
      noted.push(transcriptPath ? [taskId, sessionId, transcriptPath] : [taskId, sessionId]);
    },
  },
}));

import { noteHookSession, noteTaskSession } from '../taskSessions';

beforeEach(() => {
  noted.length = 0;
});

describe('noteHookSession', () => {
  it("records each task's sessions from its hooks once, by session id", () => {
    noteHookSession('a', { session_id: 's1' });
    noteHookSession('a', { session_id: 's1' });
    noteHookSession('b', { session_id: 's1' });
    noteHookSession('a', { session_id: 's2' });
    noteHookSession('a', {});
    noteHookSession('a', { session_id: 42 });
    expect(noted).toEqual([
      ['a', 's1'],
      ['b', 's1'],
      ['a', 's2'],
    ]);
  });

  it("records a session's transcript, again when it moves, and costs no write while it stays", () => {
    const here = { session_id: 'm1', transcript_path: '/c/projects/-wt-a/m1.jsonl' };
    const there = { session_id: 'm1', transcript_path: '/c/projects/-wt-b/m1.jsonl' };
    noteHookSession('m', here);
    noteHookSession('m', here);
    // The session entered another worktree: its transcript went with it.
    noteHookSession('m', there);
    noteHookSession('m', there);
    // A caller that names no path (the supervisor listing) changes nothing.
    noteTaskSession('m', 'm1');
    expect(noted).toEqual([
      ['m', 'm1', here.transcript_path],
      ['m', 'm1', there.transcript_path],
    ]);
  });

  it('never throws into the hook path', () => {
    expect(() => noteHookSession('gone', { session_id: 's' })).not.toThrow();
  });
});
