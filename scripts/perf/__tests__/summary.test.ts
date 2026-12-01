import { describe, expect, it } from 'vitest';
import {
  footprintMb,
  keyLatency,
  median,
  processKind,
  profileCallers,
  profileTables,
  quantiles,
  switchWindows,
} from '../summary.mjs';
import { parseOpen, parsePair, switchSteps } from '../drive.mjs';

const thread = (pid: number, tid: number, name: string) => ({
  name: 'thread_name',
  ph: 'M',
  pid,
  tid,
  args: { name },
});
const task = (
  pid: number,
  tid: number,
  ts: number,
  dur: number,
  name = 'ThreadControllerImpl::RunTask',
) => ({
  name,
  ph: 'X',
  pid,
  tid,
  ts,
  dur,
});
const mark = (ts: number) => ({ name: 'perf:switch', ph: 'R', pid: 1, tid: 10, ts });

describe('switchWindows', () => {
  const events = [
    thread(1, 10, 'CrRendererMain'),
    thread(2, 20, 'CrGpuMain'),
    thread(3, 30, 'CrBrowserMain'),
    mark(1_000_000),
    // The same mark reported twice (Chromium emits it per phase) counts once.
    { ...mark(1_000_000), ph: 'I' },
    mark(5_000_000),
    task(1, 10, 1_000_100, 30_000),
    task(1, 10, 1_500_000, 10_000),
    task(1, 10, 2_300_000, 50_000), // past the 1200 ms window
    task(1, 10, 5_000_000, 4_000),
    task(2, 20, 1_010_000, 6_000),
    // A thread without ThreadControllerImpl::RunTask falls back to RunTask.
    task(3, 30, 1_020_000, 2_000, 'RunTask'),
    task(3, 30, 1_020_500, 1_000, 'SomethingNested'),
  ];

  it("sums each thread's top-level tasks in the window after each mark", () => {
    expect(switchWindows(events, { mark: 'perf:switch', windowMs: 1200 })).toEqual([
      {
        renderer: { busyMs: 40, maxMs: 30 },
        gpu: { busyMs: 6, maxMs: 6 },
        browser: { busyMs: 2, maxMs: 2 },
      },
      {
        renderer: { busyMs: 4, maxMs: 4 },
        gpu: { busyMs: 0, maxMs: 0 },
        browser: { busyMs: 0, maxMs: 0 },
      },
    ]);
  });

  it('finds no windows without marks', () => {
    expect(
      switchWindows([thread(1, 10, 'CrRendererMain')], { mark: 'perf:switch', windowMs: 1200 }),
    ).toEqual([]);
  });
});

describe('keyLatency', () => {
  const span = (pid: number, id: string, ph: 'b' | 'e', ts: number, type?: string) => ({
    name: 'EventLatency',
    ph,
    pid,
    ts,
    id2: { local: id },
    ...(type ? { args: { event_latency: { event_type: type } } } : {}),
  });

  it('pairs begin and end per id and summarises per event type', () => {
    const events = [
      span(1, '0x1', 'b', 0, 'KEY_PRESSED'),
      span(1, '0x2', 'b', 5_000, 'KEY_PRESSED'),
      span(1, '0x1', 'e', 20_000),
      span(1, '0x2', 'e', 45_000),
      span(1, '0x3', 'b', 50_000, 'KEY_RELEASED'),
      span(1, '0x3', 'e', 50_500),
      span(1, '0x4', 'b', 60_000, 'KEY_PRESSED'), // never ended: left out
    ];
    expect(keyLatency(events)).toEqual({
      KEY_PRESSED: { n: 2, p50: 20, p90: 40, max: 40 },
      KEY_RELEASED: { n: 1, p50: 0.5, p90: 0.5, max: 0.5 },
    });
  });
});

describe('median and quantiles', () => {
  it('takes the middle, or the mean of the middle two', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([40, 10, 20, 30])).toBe(25);
    expect(median([])).toBeNull();
  });

  it('ranks to the nearest sample', () => {
    expect(quantiles([5, 1, 4, 2, 3, 6, 7, 8, 9, 10])).toEqual({ n: 10, p50: 5, p90: 9, max: 10 });
  });
});

describe('a CPU profile', () => {
  const frame = (functionName: string, url = '', lineNumber = 0) => ({
    functionName,
    url,
    lineNumber,
  });
  // root → idle; root → App → render (hot); root → App → helper.
  const profile = {
    nodes: [
      { id: 1, callFrame: frame('(root)'), children: [2, 3] },
      { id: 2, callFrame: frame('(idle)') },
      {
        id: 3,
        callFrame: frame('App', 'http://localhost:5173/app/App.tsx?t=1', 9),
        children: [4, 5],
      },
      {
        id: 4,
        callFrame: frame('render', 'http://localhost:5173/node_modules/.vite/deps/react.js', 99),
      },
      { id: 5, callFrame: frame('helper', 'http://localhost:5173/app/App.tsx', 19) },
    ],
    samples: [2, 4, 4, 5, 2],
    timeDeltas: [10_000, 3_000, 3_000, 1_500, 10_000],
  };

  it('tables self, per-script and inclusive time', () => {
    const tables = profileTables(profile, 10);
    expect(tables).toMatchObject({ totalMs: 28, busyMs: 8 });
    expect(tables.self).toEqual([
      ['(idle)', 20],
      ['render deps/react.js:100', 6],
      ['helper /app/App.tsx:20', 1.5],
    ]);
    expect(tables.byFile).toEqual([
      ['(idle)', 20],
      ['deps/react.js', 6],
      ['/app/App.tsx', 1.5],
    ]);
    expect(tables.inclusive.slice(0, 3)).toEqual([
      ['(root)', 27.5],
      ['(idle)', 20],
      ['App /app/App.tsx:10', 7.5],
    ]);
  });

  it('lists the script stacks that lead to a frame', () => {
    expect(profileCallers(profile, /^render /, 3)).toEqual([['App /app/App.tsx:10', 6]]);
  });
});

describe('processes', () => {
  it("names a process by Electron's type, utility sub-type or program", () => {
    expect(processKind('/x/Dash Helper (Renderer) --type=renderer --lang=en')).toBe('renderer');
    expect(
      processKind('/x/Helper --type=utility --utility-sub-type=network.mojom.NetworkService --y'),
    ).toBe('utility:network.mojom.NetworkService');
    expect(processKind('/bin/bash /fx/claude-stub.sh attach perfjob1')).toBe('bash');
  });

  it("reads footprint's phys_footprint in MB", () => {
    expect(footprintMb('Electron [1]: 64-bit\n    phys_footprint: 116 MB\n')).toBe(116);
    expect(footprintMb('    phys_footprint: 2144 KB\n')).toBeCloseTo(2.09, 2);
    expect(footprintMb('no such process')).toBeNull();
  });
});

describe('the switch drive', () => {
  it('selects the first of each pair unmeasured, then switches both ways per run', () => {
    expect(switchSteps([[3, 4]], 2)).toEqual([
      { task: 3, label: null },
      { task: 4, label: '3→4' },
      { task: 3, label: '4→3' },
      { task: 4, label: '3→4' },
      { task: 3, label: '4→3' },
    ]);
  });

  it('parses pairs and opens, refusing malformed ones', () => {
    expect(parsePair('3,4')).toEqual([3, 4]);
    expect(() => parsePair('3')).toThrow(/a,b/);
    expect(parseOpen('2:src/a:b.ts')).toEqual({ task: 2, file: 'src/a:b.ts' });
    expect(() => parseOpen('README.md')).toThrow(/task:file/);
  });
});
