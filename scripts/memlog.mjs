#!/usr/bin/env node
// Summarise a dev run's memory log: `pnpm memlog [file|dir] [--real-data]`.
// Reads `memory-log.1.jsonl` then `memory-log.jsonl` from the dev data folder
// (`Dash-dev`; `Dash` with --real-data; DASH_USER_DATA_DIR wins), or the file
// or folder given. Prints per hour each kind's min/median/max, the biggest
// movers over the whole log, each jump between two samples with the events
// that came between them, and the largest session.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const LOG = 'memory-log.jsonl';
const ROTATED = 'memory-log.1.jsonl';
const HOUR_MS = 3_600_000;
/** A rise this large between two samples is a jump (MB). */
const JUMP_MB = 50;
/** The kinds the hourly table shows, in order. */
const HOURLY = [
  'dash.main',
  'dash.renderer',
  'dash.gpu',
  'dash.utility',
  'children.claudeAttach.mb',
  'children.shell.mb',
  'children.lsp.mb',
  'children.other.mb',
  'sessions.totalMB',
  'sessions.count',
  'main.heapUsedMB',
  'renderer.heap.usedMB',
  'renderer.domNodes',
  'machine.availableMB',
];
/** Fields that say when, not how much. */
const NOT_MEASURES = new Set(['uptimeS', 'machine.totalMB']);

/** Dash's data folder for this platform (Electron's `appData`/<name>). */
export function defaultDataDir({
  realData = false,
  env = process.env,
  platform = process.platform,
} = {}) {
  if (env.DASH_USER_DATA_DIR) return env.DASH_USER_DATA_DIR;
  const name = realData ? 'Dash' : 'Dash-dev';
  if (platform === 'darwin') return join(homedir(), 'Library', 'Application Support', name);
  if (platform === 'win32') return join(env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), name);
  return join(env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), name);
}

/** Every JSON line of `text`; a torn or foreign line is skipped. */
export function parseLines(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (record && typeof record.t === 'string') out.push({ ...record, ms: Date.parse(record.t) });
    } catch {
      // A line cut by a crash mid-write.
    }
  }
  return out;
}

export function isMB(field) {
  return field.startsWith('dash.') || /MB$|\.mb$/.test(field);
}

/** A sample's numeric fields, flat (`children.shell.mb`); sessions as a total and a count. */
export function flatten(sample) {
  const out = {};
  const walk = (value, prefix) => {
    if (typeof value === 'number') out[prefix] = value;
    else if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [k, v] of Object.entries(value)) walk(v, prefix ? `${prefix}.${k}` : k);
    }
  };
  const { t: _t, ms: _ms, type: _type, version: _v, metric: _m, sessions, ...rest } = sample;
  walk(rest, '');
  if (Array.isArray(sessions)) {
    out['sessions.totalMB'] = sessions.reduce((n, s) => n + (s.mb ?? 0), 0);
    out['sessions.count'] = sessions.length;
  }
  for (const field of NOT_MEASURES) delete out[field];
  return out;
}

function median(sorted) {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** Least-squares slope of `points` ([ms, value]), per hour. */
function slopePerHour(points) {
  if (points.length < 2) return 0;
  const n = points.length;
  const mx = points.reduce((s, [x]) => s + x, 0) / n;
  const my = points.reduce((s, [, y]) => s + y, 0) / n;
  let num = 0;
  let den = 0;
  for (const [x, y] of points) {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  }
  return den === 0 ? 0 : (num / den) * HOUR_MS;
}

/** Whether `field` going from `prev` to `next` is a jump: +JUMP_MB for memory,
 *  for a count at least +2 and half again what it was. The machine's free
 *  memory rising is no jump, and React's dev performance measures, cleared each minute, saw-tooth by design. */
export function isJump(field, prev, next) {
  if (field.startsWith('machine.') || field === 'renderer.measuresAtClear') return false;
  const rise = next - prev;
  if (isMB(field)) return rise > JUMP_MB;
  return rise >= 2 && rise >= prev * 0.5;
}

/** The log's summary: hours, movers, jumps (with their events), the largest session. */
export function summarise(records) {
  const sorted = [...records].sort((a, b) => a.ms - b.ms);
  const samples = sorted.filter((r) => r.type === 'sample');
  const events = sorted.filter((r) => r.type === 'event');
  const flat = samples.map((s) => ({ ms: s.ms, fields: flatten(s) }));

  const byHour = new Map();
  for (const s of flat) {
    // On the local hour, as `day` prints it (a half-hour zone included).
    const hour = new Date(s.ms).setMinutes(0, 0, 0);
    if (!byHour.has(hour)) byHour.set(hour, []);
    byHour.get(hour).push(s);
  }
  const hours = [...byHour].map(([start, list]) => {
    const kinds = {};
    for (const field of HOURLY) {
      const values = list.map((s) => s.fields[field]).filter((v) => v !== undefined);
      if (values.length === 0) continue;
      values.sort((a, b) => a - b);
      kinds[field] = { min: values[0], median: median(values), max: values.at(-1) };
    }
    return { start, samples: list.length, kinds };
  });

  const series = new Map();
  for (const s of flat) {
    for (const [field, value] of Object.entries(s.fields)) {
      if (!series.has(field)) series.set(field, []);
      series.get(field).push([s.ms, value]);
    }
  }
  const movers = [...series]
    .map(([field, points]) => ({ field, perHour: slopePerHour(points), mb: isMB(field) }))
    .filter((m) => Math.abs(m.perHour) >= 0.5)
    .sort((a, b) => Math.abs(b.perHour) - Math.abs(a.perHour));

  const jumps = [];
  for (let i = 1; i < flat.length; i++) {
    const prev = flat[i - 1];
    const cur = flat[i];
    const rises = Object.entries(cur.fields)
      .filter(
        ([field, value]) =>
          prev.fields[field] !== undefined && isJump(field, prev.fields[field], value),
      )
      .map(([field, value]) => ({ field, from: prev.fields[field], to: value }));
    if (rises.length === 0) continue;
    const between = events.filter((e) => e.ms > prev.ms && e.ms <= cur.ms);
    jumps.push({ ms: cur.ms, rises, events: between });
  }

  let largestSession = null;
  for (const s of samples) {
    for (const session of s.sessions ?? []) {
      if (!largestSession || session.mb > largestSession.mb)
        largestSession = { ...session, ms: s.ms };
    }
  }

  return {
    samples: samples.length,
    events: events.length,
    from: samples[0]?.ms,
    to: samples.at(-1)?.ms,
    hours,
    movers,
    jumps,
    largestSession,
  };
}

const time = (ms) => new Date(ms).toLocaleTimeString([], { hour12: false });
const day = (ms) => {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const unit = (field) => (isMB(field) ? ' MB' : '');

function eventLine(e) {
  const { t: _t, ms, type: _type, name, ...fields } = e;
  const detail = Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
  return `      ${time(ms)}  ${name}${detail ? `  ${detail}` : ''}`;
}

/** The summary as plain text for a terminal. */
export function formatSummary(s) {
  if (s.samples === 0) return 'No samples in the log yet (a dev run writes one a minute).';
  const out = [];
  const hours = ((s.to - s.from) / HOUR_MS).toFixed(1);
  out.push(
    `${s.samples} samples and ${s.events} events over ${hours} h, ${day(s.from)} to ${day(s.to)}`,
  );
  const width = Math.max(...HOURLY.map((f) => f.length));
  for (const h of s.hours) {
    out.push('', `${day(h.start)}  (${h.samples} samples)        min  median     max`);
    for (const [field, k] of Object.entries(h.kinds)) {
      const cells = [k.min, k.median, k.max].map((v) => String(v).padStart(7)).join(' ');
      out.push(`  ${field.padEnd(width)}  ${cells}${unit(field)}`);
    }
  }
  const short = s.to - s.from < HOUR_MS ? ' (under an hour of log: rates are noise)' : '';
  out.push('', `Biggest movers (linear growth over the whole log)${short}`);
  if (s.movers.length === 0) out.push('  none');
  for (const m of s.movers.slice(0, 20)) {
    const rate = `${m.perHour >= 0 ? '+' : ''}${m.perHour.toFixed(1)}`;
    out.push(`  ${m.field.padEnd(width + 6)} ${rate.padStart(9)} ${m.mb ? 'MB/h' : '/h'}`);
  }
  out.push('', `Jumps (+${JUMP_MB} MB, or a count up by half) and the events before each`);
  if (s.jumps.length === 0) out.push('  none');
  for (const j of s.jumps) {
    const rises = j.rises.map((r) => `${r.field} ${r.from} → ${r.to}${unit(r.field)}`).join(', ');
    out.push(`  ${time(j.ms)}  ${rises}`);
    if (j.events.length === 0) out.push('      (no events)');
    for (const e of j.events) out.push(eventLine(e));
  }
  if (s.largestSession) {
    const { taskId, mb, ageS, ms } = s.largestSession;
    const age = ageS === undefined ? '' : `, ${(ageS / 3600).toFixed(1)} h old`;
    out.push('', `Largest session: ${taskId}, ${mb} MB at ${day(ms)}${age}`);
  }
  return out.join('\n');
}

function readLog(target) {
  const files = statSync(target).isDirectory()
    ? [join(target, ROTATED), join(target, LOG)]
    : [target];
  return files
    .filter((f) => existsSync(f))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
}

function main(argv) {
  const realData = argv.includes('--real-data');
  const target = argv.find((a) => !a.startsWith('--')) ?? defaultDataDir({ realData });
  if (!existsSync(target)) {
    console.error(`memlog: ${target} does not exist (a dev run writes ${LOG} in its data folder).`);
    process.exit(1);
  }
  console.log(formatSummary(summarise(parseLines(readLog(target)))));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
