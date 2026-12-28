// A session's transcript file as a recording: the lines the conversation is
// read from, without what this machine and the clock put in them.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sleep } from '../instance/process.mjs';

const QUEUED = 'queued_command';
/** What Dash reads of a line (`claudeContract/transcript`). The rest is mostly this machine's. */
const READ = [
  ...['type', 'subtype', 'uuid', 'parentUuid', 'logicalParentUuid', 'timestamp'],
  ...['isMeta', 'isSidechain', 'isCompactSummary', 'origin', 'requestSessionId', 'content'],
  ...['message', 'attachment', 'toolUseResult', 'toolDenialKind'],
];
const READ_OF_MESSAGE = ['id', 'content'];

const pick = (from, keys) =>
  Object.fromEntries(keys.flatMap((key) => (key in from ? [[key, from[key]]] : [])));

const isRead = ({ type, attachment }) =>
  ['user', 'assistant', 'system'].includes(type) ||
  (type === 'attachment' && attachment.type === QUEUED);

/** Ids by the name they get, each numbered in the order the file has them. */
const IDS = {
  uuid: /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g,
  msg: /\bmsg_parity\d+\b/g,
  toolu: /\btoolu_parity\d+\b/g,
};
/** A background task's id has no shape of its own, so it is known by what names it. */
const TASK_ID = /(?:"(?:backgroundTaskId|agentId|task_id|taskId)":"|<task-id>)([\w-]+)/g;

function numbered(text) {
  const tasks = [...new Set([...text.matchAll(TASK_ID)].map(([, id]) => id))];
  const kinds = Object.entries(IDS);
  if (tasks.length) kinds.push(['task', new RegExp(`\\b(?:${tasks.join('|')})\\b`, 'g')]);
  return kinds.reduce((out, [kind, pattern]) => {
    const ids = [...new Set(out.match(pattern))];
    return out.replace(pattern, (id) => `${kind}-${ids.indexOf(id) + 1}`);
  }, text);
}

const RULES = [
  [/\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, '2026-01-01T00:00:00.000Z'],
  // How long something took, in a result or a notification.
  [/("\w*(?:Ms|Seconds)":)[\d.]+/g, '$10'],
  [/<duration_ms>\d+/g, '<duration_ms>0'],
  [/"runId":"[^"]*"/g, '"runId":"a-run"'],
  // Where Claude Code keeps a task's output, by the person's number and the project's path.
  [/\/(?:private\/)?tmp\/claude-\d+\/[^/"]+\//g, '/outputs/'],
  // The mock's slow reply, stopped at some word.
  [/\bword1 (?:word\d+ )*/g, 'word1 '],
];

const QUIET_MS = 1000;
const LIMIT_MS = 15_000;

/** A file's text once nothing is added to it: a line may be written a moment after the screen shows it. */
async function readQuiet(file) {
  const deadline = Date.now() + LIMIT_MS;
  let text = readFileSync(file, 'utf8');
  while (Date.now() < deadline) {
    await sleep(QUIET_MS);
    const now = readFileSync(file, 'utf8');
    if (now === text) return text;
    text = now;
  }
  throw new Error(`${file} is still written to`);
}

/** The lines of the only session in `config`, for `normalise` to name the paths in. */
export async function readTranscript(config) {
  const projects = join(config, 'projects');
  const [file, ...others] = readdirSync(projects, { recursive: true }).filter((path) =>
    /^[^/]+\/[^/]+\.jsonl$/.test(path),
  );
  if (!file || others.length) throw new Error(`Not one transcript in ${projects}`);
  const text = await readQuiet(join(projects, file));
  const lines = text
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter(isRead)
    .map(({ message, ...line }) =>
      JSON.stringify(
        pick({ ...line, ...(message && { message: pick(message, READ_OF_MESSAGE) }) }, READ),
      ),
    );
  return RULES.reduce(
    (out, [pattern, to]) => out.replace(pattern, to),
    numbered(lines.join('\n')),
  ).split('\n');
}
