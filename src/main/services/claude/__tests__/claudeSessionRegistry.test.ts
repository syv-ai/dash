import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeHome } from '../claudePaths';
import {
  currentSessionId,
  liveSessions,
  messageAddresses,
  readLiveSessions,
  sessionRef,
} from '../claudeSessionRegistry';

let dir: string;
let sessionsDir: string;
let sock: string;

const entry = (extra: Record<string, unknown> = {}) => ({
  pid: process.pid,
  sessionId: 'sess-1',
  cwd: '/wt',
  kind: 'bg',
  jobId: 'job-1',
  name: 'fix/login',
  messagingSocketPath: sock,
  status: 'idle',
  updatedAt: 1,
  ...extra,
});

function write(name: string, body: unknown): void {
  fs.writeFileSync(
    path.join(sessionsDir, name),
    typeof body === 'string' ? body : JSON.stringify(body),
  );
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-sessions-'));
  sessionsDir = path.join(dir, 'sessions');
  fs.mkdirSync(sessionsDir);
  sock = path.join(dir, 'live.sock');
  fs.writeFileSync(sock, '');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('readLiveSessions', () => {
  it('maps each live session by its job id', () => {
    write(`${process.pid}.json`, entry());
    expect(readLiveSessions(new ClaudeHome('second', dir)).get('job-1')).toEqual({
      pid: process.pid,
      sessionId: 'sess-1',
      name: 'fix/login',
      messagingSocketPath: sock,
      status: 'idle',
      startedAt: null,
    });
  });

  it('skips entries whose process is gone, malformed or partial files (no numeric pid, no job id) and the .key files', () => {
    write('999999.json', entry({ pid: 999_999, jobId: 'job-dead' }));
    write('1.json', '{"pid":');
    write('2.json', '[]');
    write('3.json', { jobId: 'job-no-pid' });
    write('4.json', entry({ pid: 'x', jobId: 'job-bad-pid' }));
    write('5.json', entry({ jobId: undefined }));
    write(`${process.pid}.abc.key`, 'secret');
    write(`${process.pid}.json`, entry());
    expect([...readLiveSessions(new ClaudeHome('second', dir)).keys()]).toEqual(['job-1']);
  });

  it('reads a socket that is no string, and a missing status, as null', () => {
    write(`${process.pid}.json`, entry({ messagingSocketPath: 5, status: undefined }));
    expect(readLiveSessions(new ClaudeHome('second', dir)).get('job-1')).toMatchObject({
      messagingSocketPath: null,
      status: null,
    });
  });

  it('reports no socket when the socket file is gone', () => {
    write(`${process.pid}.json`, entry({ messagingSocketPath: path.join(dir, 'gone.sock') }));
    expect(
      readLiveSessions(new ClaudeHome('second', dir)).get('job-1')?.messagingSocketPath,
    ).toBeNull();
  });

  it('prefers the most recently updated entry for a job', () => {
    write('a.json', entry({ updatedAt: 1, status: 'busy' }));
    write('b.json', entry({ updatedAt: 5, status: 'idle' }));
    expect(readLiveSessions(new ClaudeHome('second', dir)).get('job-1')?.status).toBe('idle');
  });

  it('is empty when there is no sessions folder', () => {
    expect(readLiveSessions(new ClaudeHome('second', path.join(dir, 'nope'))).size).toBe(0);
  });
});

describe('liveSessions', () => {
  afterEach(() => vi.unstubAllEnvs());

  it("gives each task its job's session, from one read of the registry", () => {
    vi.stubEnv('CLAUDE_CONFIG_DIR', dir);
    write(`${process.pid}.json`, entry());
    const liveOf = liveSessions();
    expect(liveOf({ id: 't1', jobId: 'job-1', sessionHome: null })?.sessionId).toBe('sess-1');
    expect(liveOf({ id: 't2', jobId: null, sessionHome: null })).toBeUndefined();
    // Another look would find it.
    write('later.json', entry({ jobId: 'job-2' }));
    expect(liveOf({ id: 't2', jobId: 'job-2', sessionHome: null })).toBeUndefined();
    expect(liveSessions()({ id: 't2', jobId: 'job-2', sessionHome: null })).toBeDefined();
  });
});

describe('messageAddresses', () => {
  // Read off a real ListAgents row (Claude Code 2.1.310): `… [01018e]`.
  it('derives the ref the way ListAgents prints it', () => {
    expect(sessionRef('/tmp/cc-socks/10352.sock')).toBe('01018e');
  });

  it('gives the name [ref] and uds forms of a live session', () => {
    write(`${process.pid}.json`, entry());
    expect(messageAddresses(readLiveSessions(new ClaudeHome('second', dir)).get('job-1'))).toEqual({
      ref: `fix/login [${sessionRef(sock)}]`,
      uds: `uds:${sock}`,
    });
  });

  it('is null for a job with no live session or socket', () => {
    write(`${process.pid}.json`, entry());
    expect(messageAddresses(undefined)).toBeNull();
    fs.rmSync(sock);
    expect(
      messageAddresses(readLiveSessions(new ClaudeHome('second', dir)).get('job-1')),
    ).toBeNull();
  });
});

it('names the session a job is in: the live one, else the one its next wake resumes, else the recorded', () => {
  vi.stubEnv('CLAUDE_CONFIG_DIR', dir);
  try {
    const task = { id: 't', jobId: 'job-1', sessionId: 'recorded', sessionHome: null };
    expect(currentSessionId(task)).toBe('recorded');
    fs.mkdirSync(path.join(dir, 'jobs', 'job-1'), { recursive: true });
    const state = path.join(dir, 'jobs', 'job-1', 'state.json');
    fs.writeFileSync(state, JSON.stringify({ sessionId: 'first', resumeSessionId: 'resumed' }));
    expect(currentSessionId(task)).toBe('resumed');
    // A conversation only just resumed is in the state file from its first message on.
    write(`${process.pid}.json`, entry({ sessionId: 'live' }));
    expect(currentSessionId(task)).toBe('live');
    expect(currentSessionId({ ...task, jobId: null })).toBe('recorded');
  } finally {
    vi.unstubAllEnvs();
  }
});
