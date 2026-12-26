/**
 * Claude Code's session registry: one `<configDir>/sessions/<pid>.json` per
 * running session, which names its job id, status and messaging socket (the
 * address another session's SendMessage reaches it at). Read-only; the
 * `.key` files beside them are secrets and never opened. Entries are left
 * behind by sessions that died, so only one whose process is alive counts.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { ClaudeHome } from './claudePaths';
import { homeOf } from './homes';
import { JOB_STATE_FILE } from './jobsWatcher';
import { caught } from '@shared/caught';
import type { Task, TaskMessageAddresses } from '@shared/types';
import { claudeVersionFor, parseClaudeVersion } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { checkSessionEntry } from '@main/claudeContract/internalSchemas';

/** A registry file's fields Dash uses. */
export interface SessionEntry {
  pid: number;
  sessionId: string | null;
  jobId: string | null;
  /** The display name other sessions see (`--name`, or a later `/rename`). */
  name: string | null;
  messagingSocketPath: string | null;
  /** Claude Code's own word: `idle`, `busy`, … */
  status: string | null;
  updatedAt: number;
  startedAt: number | null;
}

/** A session that runs now. `messagingSocketPath` is null when its socket is gone. */
export interface LiveSession {
  pid: number;
  sessionId: string | null;
  name: string | null;
  messagingSocketPath: string | null;
  status: string | null;
  /** When this process took the session on, epoch ms: each respawn's own. The process
   *  itself can be older, as Claude Code keeps spare ones. */
  startedAt: number | null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function sessionEntryFrom(o: unknown): SessionEntry | null {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  if (typeof r.pid !== 'number' || !Number.isInteger(r.pid) || r.pid <= 0) return null;
  return {
    pid: r.pid,
    sessionId: str(r.sessionId),
    jobId: str(r.jobId),
    name: str(r.name),
    messagingSocketPath: str(r.messagingSocketPath),
    status: str(r.status),
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : 0,
    startedAt: typeof r.startedAt === 'number' ? r.startedAt : null,
  };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * The live sessions of `home`, by job id. A job with several entries
 * (a crashed run's file left beside the new one) keeps the newest.
 */
export function readLiveSessions(home: ClaudeHome): Map<string, LiveSession> {
  const dir = path.join(home.configDir(), 'sessions');
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return new Map();
  }
  const newest = new Map<string, SessionEntry>();
  for (const name of names) {
    let raw: string;
    try {
      raw = fs.readFileSync(path.join(dir, name), 'utf8');
    } catch {
      continue; // removed while listing
    }
    const obj = parseJson(raw);
    const entry = sessionEntryFrom(obj);
    if (!entry?.jobId || !isAlive(entry.pid)) continue;
    // Live entries only: a dead session's file is an older version's.
    const version = (obj as { version?: unknown }).version;
    reportFindings(
      'session-registry',
      checkSessionEntry(obj),
      typeof version === 'string'
        ? (parseClaudeVersion(version)?.join('.') ?? 'unknown')
        : claudeVersionFor(),
    );
    const seen = newest.get(entry.jobId);
    if (!seen || entry.updatedAt > seen.updatedAt) newest.set(entry.jobId, entry);
  }
  const live = new Map<string, LiveSession>();
  for (const [jobId, e] of newest) {
    live.set(jobId, {
      pid: e.pid,
      sessionId: e.sessionId,
      name: e.name,
      messagingSocketPath:
        e.messagingSocketPath && fs.existsSync(e.messagingSocketPath)
          ? e.messagingSocketPath
          : null,
      status: e.status,
      startedAt: e.startedAt,
    });
  }
  return live;
}

/**
 * The session `jobId`'s next wake resumes, from its state file; null when that
 * can't say. Its own `sessionId`, and the listing's while the job sleeps, stay
 * the one it was started with after /clear or /resume took it on to another
 * (verified live, 2.1.358).
 */
export function resumedSession(home: ClaudeHome, jobId: string): string | null {
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(home.jobsDir(), jobId, JOB_STATE_FILE), 'utf8');
  } catch (err) {
    // The job is gone, or its folder is away.
    caught('sessionRegistry.jobState', err);
    return null;
  }
  return str((parseJson(raw) as { resumeSessionId?: unknown } | null)?.resumeSessionId) || null;
}

/** A task's live session; undefined when its job isn't running. */
export type LiveSessionOf = (
  task: Pick<Task, 'id' | 'jobId' | 'sessionHome'>,
) => LiveSession | undefined;

/** The tasks' live sessions, for one look at them: each home is read at most once, and only for a task with a job. */
export function liveSessions(): LiveSessionOf {
  const read = new Map<ClaudeHome['id'], Map<string, LiveSession>>();
  return (task) => {
    if (!task.jobId) return undefined;
    const home = homeOf(task);
    let sessions = read.get(home.id);
    if (!sessions) read.set(home.id, (sessions = readLiveSessions(home)));
    return sessions.get(task.jobId);
  };
}

/** The session the task's job is in, running or asleep; without a job, the last one recorded. */
export function currentSessionId(
  task: Pick<Task, 'id' | 'jobId' | 'sessionId' | 'sessionHome'>,
  liveOf: LiveSessionOf = liveSessions(),
): string | null {
  const live = liveOf(task)?.sessionId;
  if (live) return live;
  return (task.jobId && resumedSession(homeOf(task), task.jobId)) || task.sessionId;
}

/** Where SendMessage reaches a live session (`uds:<socket>`); null when it is not running. */
export function messageAddress(session: LiveSession | undefined): string | null {
  const socket = session?.messagingSocketPath;
  return socket ? `uds:${socket}` : null;
}

/**
 * The `[ref]` ListAgents prints beside a session's name: the first 6 hex
 * digits of sha256(`session:<socket>`). Claude Code shows more digits when two
 * refs collide, but resolves any 6-digit or longer prefix.
 */
export function sessionRef(socketPath: string): string {
  return createHash('sha256').update(`session:${socketPath}`).digest('hex').slice(0, 6);
}

/** Every form of a session's address; null when it is not running. */
export function messageAddresses(session: LiveSession | undefined): TaskMessageAddresses | null {
  const socket = session?.messagingSocketPath;
  if (!session || !socket) return null;
  const ref = sessionRef(socket);
  return {
    ref: session.name ? `${session.name} [${ref}]` : `[${ref}]`,
    uds: `uds:${socket}`,
  };
}
