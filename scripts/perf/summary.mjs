// Pure summaries of what the perf commands record: a trace's busy time per
// window after each switch, key latency, a CPU profile's tables, and a
// process's kind and footprint.

/** The thread task Chromium wraps every top-level task in; older builds name it RunTask. */
const TOP_TASKS = ['ThreadControllerImpl::RunTask', 'RunTask'];

const ms = (us) => Math.round(us / 1000);

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  if (!sorted.length) return null;
  return Number.isInteger(mid)
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid - 0.5];
}

/** Nearest-rank p50, p90 and max of `values`. */
export function quantiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (q) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
  return { n: sorted.length, p50: rank(0.5), p90: rank(0.9), max: sorted.at(-1) };
}

const threadKey = (event) => `${event.pid}:${event.tid}`;

/**
 * Per `mark` (a `performance.mark` the page set at each click): the renderer's,
 * GPU's and browser main's top-level task time starting in the `windowMs`
 * after it, and the longest task, in ms. The renderer is the thread that set
 * the mark.
 */
export function switchWindows(events, { mark, windowMs }) {
  const names = new Map(
    events.filter((e) => e.name === 'thread_name').map((e) => [threadKey(e), e.args.name]),
  );
  const keyNamed = (name) => [...names].find(([, n]) => n === name)?.[0];
  const marks = [
    ...new Map(
      events.filter((e) => e.name === mark && e.ph !== 'e').map((e) => [e.ts, e]),
    ).values(),
  ].sort((a, b) => a.ts - b.ts);
  if (!marks.length) return [];
  const threads = {
    renderer: threadKey(marks[0]),
    gpu: keyNamed('CrGpuMain'),
    browser: keyNamed('CrBrowserMain'),
  };
  const tasks = Object.fromEntries(
    Object.entries(threads).map(([role, key]) => {
      const onThread = events.filter((e) => e.ph === 'X' && threadKey(e) === key);
      const top = TOP_TASKS.find((name) => onThread.some((e) => e.name === name));
      return [role, onThread.filter((e) => e.name === top)];
    }),
  );
  return marks.map(({ ts }) =>
    Object.fromEntries(
      Object.entries(tasks).map(([role, list]) => {
        const inWindow = list.filter((e) => e.ts >= ts && e.ts < ts + windowMs * 1000);
        const durations = inWindow.map((e) => e.dur ?? 0);
        return [
          role,
          {
            busyMs: ms(durations.reduce((a, b) => a + b, 0)),
            maxMs: ms(Math.max(0, ...durations)),
          },
        ];
      }),
    ),
  );
}

/** Key-to-frame latency from the trace's EventLatency spans, per event type, in ms. */
export function keyLatency(events) {
  const open = new Map();
  const byType = {};
  const spans = events.filter((e) => e.name === 'EventLatency').sort((a, b) => a.ts - b.ts);
  for (const event of spans) {
    const key = `${event.pid}:${event.id2?.local ?? event.id}`;
    if (event.ph === 'b') open.set(key, event);
    else if (event.ph === 'e' && open.has(key)) {
      const begin = open.get(key);
      open.delete(key);
      const type = begin.args?.event_latency?.event_type ?? begin.args?.data?.type ?? 'unknown';
      (byType[type] ??= []).push((event.ts - begin.ts) / 1000);
    }
  }
  return Object.fromEntries(Object.entries(byType).map(([type, list]) => [type, quantiles(list)]));
}

/** A frame's script as a path: no origin, no query, from `dist/` or `node_modules/` on. */
function scriptOf(url) {
  const path = url.replace(/^[a-z]+:\/\/[^/]*/, '').replace(/\?.*$/, '');
  const from = path.search(/\/(dist|node_modules)\//);
  return (from >= 0 ? path.slice(from + 1) : path).replace(
    /^node_modules\/\.vite\/deps\//,
    'deps/',
  );
}

/** Each sample node's self time (µs), and the profile's nodes by id and parent ids. */
function profileTree(profile) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parent = new Map();
  for (const node of profile.nodes)
    for (const child of node.children ?? []) parent.set(child, node.id);
  const self = new Map();
  profile.samples.forEach((id, i) =>
    self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)),
  );
  return { byId, parent, self };
}

/** A frame as `function script:line`; a native one ((idle), (program), a DOM call) as its name. */
const frameName = ({ callFrame: f }) =>
  f.url
    ? `${f.functionName || '(anonymous)'} ${scriptOf(f.url)}:${f.lineNumber + 1}`
    : f.functionName || '(native)';

/** The `top` largest totals as [name, ms] rows, to 0.1 ms: one frame's share is often below 1 ms. */
const topOf = (totals, top) =>
  [...totals]
    .sort((a, b) => b[1] - a[1])
    .slice(0, top)
    .map(([name, us]) => [name, Math.round(us / 100) / 10]);

/**
 * A CPU profile's total and busy (non-idle) ms, and its top `top` frames by
 * self time, by script and by inclusive time, as [name, ms] rows.
 */
export function profileTables(profile, top) {
  const { byId, parent, self } = profileTree(profile);
  const selfBy = new Map();
  const fileBy = new Map();
  const inclusiveBy = new Map();
  const add = (map, key, us) => map.set(key, (map.get(key) ?? 0) + us);
  let total = 0;
  let idle = 0;
  for (const [id, us] of self) {
    const node = byId.get(id);
    total += us;
    if (node.callFrame.functionName === '(idle)') idle += us;
    add(selfBy, frameName(node), us);
    add(fileBy, scriptOf(node.callFrame.url) || frameName(node), us);
    const seen = new Set();
    for (let at = id; at !== undefined; at = parent.get(at)) {
      const name = frameName(byId.get(at));
      if (!seen.has(name)) add(inclusiveBy, name, us);
      seen.add(name);
    }
  }
  return {
    totalMs: ms(total),
    busyMs: ms(total - idle),
    self: topOf(selfBy, top),
    byFile: topOf(fileBy, top),
    inclusive: topOf(inclusiveBy, top),
  };
}

/**
 * The stacks (up to `depth` script frames, nearest first) that lead to the
 * frames whose name matches `pattern`, by the self time they lead to.
 */
export function profileCallers(profile, pattern, depth, top = 25) {
  const { byId, parent, self } = profileTree(profile);
  const stacks = new Map();
  for (const [id, us] of self) {
    if (!pattern.test(frameName(byId.get(id)))) continue;
    const chain = [];
    for (let at = parent.get(id); at !== undefined && chain.length < depth; at = parent.get(at)) {
      const node = byId.get(at);
      if (node.callFrame.url && !node.callFrame.url.startsWith('node:'))
        chain.push(frameName(node));
    }
    const key = chain.join(' < ') || '(no script caller)';
    stacks.set(key, (stacks.get(key) ?? 0) + us);
  }
  return topOf(stacks, top);
}

/** A process's kind from its command line: Electron's `--type` (and utility sub-type), or its program. */
export function processKind(command) {
  const type = command.match(/--type=([\w-]+)/)?.[1];
  if (!type) return command.split(' ')[0].split('/').pop();
  const sub = command.match(/--utility-sub-type=([\w.]+)/)?.[1];
  return sub ? `${type}:${sub}` : type;
}

const UNITS = { B: 1 / 1024 ** 2, KB: 1 / 1024, MB: 1, GB: 1024 };

/** The phys_footprint `footprint -p` prints, in MB; null when absent. */
export function footprintMb(output) {
  const [, value, unit] = output.match(/phys_footprint:\s*([\d.]+)\s*([KMG]?B)/) ?? [];
  return value ? Number(value) * UNITS[unit] : null;
}
