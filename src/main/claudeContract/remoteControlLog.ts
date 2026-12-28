import * as fs from 'fs';
import { claudeVersionFor, parseClaudeVersion } from './claudeVersions';
import { reportFindings } from './driftReporter';

/**
 * What a session's transcript last says of Remote Control. The job's
 * `state.json` says only whether it names a link; why one went, and whether a
 * link it still names is dead, Claude Code writes to the conversation.
 */
export type RemoteControlEvent =
  /** `asked`: by `/remote-control`, not by Claude Code itself as the session started. */
  | { kind: 'connected'; asked: boolean }
  /** The person disconnected it: in the `/remote-control` panel, or from another device. */
  | { kind: 'disconnected' }
  /** Claude Code lost it, or couldn't connect; `reason` is its own sentence. */
  | { kind: 'lost'; reason: string };

/** Where reading a transcript stopped: the next read goes on from there. */
export interface RemoteControlLog {
  file: string;
  offset: number;
  event: RemoteControlEvent | null;
  /** It connected at some point, whatever was said since. */
  connected: boolean;
  /** `/remote-control` ran and what came of it isn't written yet. */
  asking: boolean;
}

/** The most of a transcript one read goes back over, from its end. */
const MAX_READ_BYTES = 64 * 1024 * 1024;
const CHUNK_BYTES = 1024 * 1024;

const DISCONNECTED =
  /^Remote Control disconnected(?:\.?$|\b.*\bsession was (?:ended|archived)\b.*\bfrom another device\b)/i;
const LOST =
  /^Remote Control (?:disconnected|failed|stopped|not started|could(?:n['’]t| not)|got an unexpected|was turned off|is (?:disabled|not|unavailable)|isn['’]t)\b/i;
/** Said of a connection that is up: which of the conversation the other devices see. */
const ASIDE = /^Remote Control does(?:n['’]t| not) show\b/i;

/**
 * Read on in `file` from `log` (null: from the start, or as far back as one
 * read goes). An event before `since` (epoch ms) belongs to an earlier process
 * of the job and is passed over. A file that can't be read leaves `log` as it was.
 */
export async function readRemoteControlLog(
  file: string,
  log: RemoteControlLog | null,
  since = 0,
): Promise<RemoteControlLog> {
  // Another transcript of the same process (/clear): what was last said still holds.
  const from: RemoteControlLog =
    log?.file === file
      ? log
      : {
          file,
          offset: 0,
          event: log?.event ?? null,
          connected: log?.connected ?? false,
          asking: log?.asking ?? false,
        };
  try {
    return await readOn(from, since);
  } catch {
    return from;
  }
}

async function readOn(from: RemoteControlLog, since: number): Promise<RemoteControlLog> {
  const next = { ...from };
  const handle = await fs.promises.open(from.file, 'r');
  try {
    const { size } = await handle.stat();
    let at = Math.max(next.offset, size - MAX_READ_BYTES);
    let rest = Buffer.alloc(0);
    while (at < size) {
      const chunk = Buffer.alloc(Math.min(CHUNK_BYTES, size - at));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, at);
      if (bytesRead === 0) break;
      at += bytesRead;
      const data = Buffer.concat([rest, chunk.subarray(0, bytesRead)]);
      let start = 0;
      for (let end = data.indexOf(10); end !== -1; end = data.indexOf(10, start)) {
        takeLine(next, data.subarray(start, end), since);
        start = end + 1;
      }
      rest = data.subarray(start);
    }
    // A last line still being written is read again, whole, next time.
    next.offset = at - rest.length;
  } finally {
    await handle.close();
  }
  return next;
}

/** One transcript line, taken into `log` when it is about Remote Control. */
function takeLine(log: RemoteControlLog, line: Buffer, since: number): void {
  // Most lines are not, and some are megabytes: no parse for those.
  if (!line.includes('"system"')) return;
  const json = line.toString('utf8');
  if (!/remote.control/i.test(json)) return;
  let entry: Record<string, unknown>;
  try {
    entry = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return;
  }
  // Only Claude Code writes `system` entries: a message quoting its words isn't one.
  if (entry.type !== 'system' || typeof entry.content !== 'string') return;
  if (!(Date.parse(String(entry.timestamp)) >= since)) return;
  const text = entry.content.replace(/<\/?local-command-stdout>/g, '').trim();
  if (entry.subtype === 'bridge_status') {
    log.event = { kind: 'connected', asked: log.asking };
    log.connected = true;
    log.asking = false;
  } else if (entry.subtype === 'local_command') {
    if (/<command-name>\/(?:remote-control|rc)<\/command-name>/.test(text)) log.asking = true;
    else if (DISCONNECTED.test(text)) end(log, { kind: 'disconnected' });
    else if (LOST.test(text)) end(log, { kind: 'lost', reason: reasonOf(text) });
  } else if (entry.subtype === 'informational' && /^Remote Control\b/i.test(text)) {
    if (DISCONNECTED.test(text)) end(log, { kind: 'disconnected' });
    else if (LOST.test(text)) end(log, { kind: 'lost', reason: reasonOf(text) });
    else if (!ASIDE.test(text)) {
      const version = parseClaudeVersion(String(entry.version))?.join('.') ?? claudeVersionFor();
      reportFindings('remote-control', [{ kind: 'unparseable-output', path: 'content' }], version);
    }
  }
}

function end(log: RemoteControlLog, event: RemoteControlEvent): void {
  log.event = event;
  log.asking = false;
}

/** The first sentence of why, without "Remote Control disconnected —" before it. */
function reasonOf(text: string): string {
  const why = text.replace(/^Remote Control (?:disconnected|failed|stopped)\s*[—–:-]+\s*/i, '');
  const sentence = (/^.*?[.!?](?=\s|$)/s.exec(why)?.[0] ?? why.split(/\s[—–]\s/)[0]!).trim();
  const full = /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
  return full.charAt(0).toUpperCase() + full.slice(1);
}
