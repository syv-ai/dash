import { describe, expect, it } from 'vitest';
import { defaultDataDir, formatSummary, parseLines, summarise } from '../memlog.mjs';

const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 10, min)).toISOString();

function sample(min: number, over: { renderer?: number; terminals?: number; session?: number }) {
  return JSON.stringify({
    t: at(min),
    type: 'sample',
    uptimeS: min * 60,
    version: '0.25.0',
    metric: 'footprint',
    dash: { main: 120, renderer: over.renderer ?? 500, gpu: 90, utility: 30 },
    children: { claudeAttach: { mb: 60, count: 1 }, shell: { mb: 5, count: 1 } },
    sessions: [{ taskId: 't1', mb: over.session ?? 400, ageS: 100 }],
    machine: { totalMB: 16384, availableMB: 4000 - min },
    renderer: { 'terminals.count': over.terminals ?? 2, ageS: 5 },
  });
}
const event = (min: number, sec: number, name: string, fields = {}) =>
  JSON.stringify({
    ...fields,
    t: new Date(Date.parse(at(min)) + sec * 1000).toISOString(),
    type: 'event',
    name,
  });

const log = [
  sample(0, {}),
  event(0, 30, 'window.blur'),
  sample(1, { renderer: 510 }),
  event(1, 20, 'task.selected', { taskId: 't2' }),
  event(1, 40, 'terminal.attached', { id: 't2' }),
  sample(2, { renderer: 700, terminals: 4 }),
  '{"t": "torn li',
  sample(3, { renderer: 705, terminals: 4, session: 900 }),
  sample(4, { renderer: 710, terminals: 4 }),
].join('\n');

describe('summarise', () => {
  const s = summarise(parseLines(log));

  it('reads every whole line and skips a torn one', () => {
    expect(s.samples).toBe(5);
    expect(s.events).toBe(3);
  });

  it('gives each hour’s min, median and max per kind', () => {
    expect(s.hours).toHaveLength(1);
    expect(s.hours[0].samples).toBe(5);
    expect(s.hours[0].kinds['dash.renderer']).toEqual({ min: 500, median: 700, max: 710 });
    expect(s.hours[0].kinds['sessions.count']).toEqual({ min: 1, median: 1, max: 1 });
  });

  it('ranks the fields by their growth per hour', () => {
    const [top] = s.movers;
    expect(top).toMatchObject({ field: 'dash.renderer', mb: true });
    expect(top.perHour).toBeGreaterThan(3000);
    expect(s.movers.some((m: { field: string }) => m.field === 'dash.main')).toBe(false);
  });

  it('pairs each jump with the events between its two samples', () => {
    expect(s.jumps).toHaveLength(2);
    const [rendererJump, sessionJump] = s.jumps;
    expect(rendererJump.rises).toEqual([
      { field: 'dash.renderer', from: 510, to: 700 },
      { field: 'renderer.terminals.count', from: 2, to: 4 },
    ]);
    expect(rendererJump.events.map((e: { name: string }) => e.name)).toEqual([
      'task.selected',
      'terminal.attached',
    ]);
    expect(sessionJump.rises).toEqual([{ field: 'sessions.totalMB', from: 400, to: 900 }]);
    expect(sessionJump.events).toEqual([]);
  });

  it('names the largest session', () => {
    expect(s.largestSession).toMatchObject({ taskId: 't1', mb: 900 });
  });

  it('prints every section', () => {
    const text = formatSummary(s);
    expect(text).toContain('5 samples and 3 events');
    expect(text).toContain('Biggest movers');
    expect(text).toContain('dash.renderer 510 → 700 MB');
    expect(text).toContain('task.selected  taskId=t2');
    expect(text).toContain('Largest session: t1, 900 MB');
  });
});

describe('defaultDataDir', () => {
  it('is the dev folder unless --real-data, and DASH_USER_DATA_DIR wins', () => {
    expect(defaultDataDir({ env: {}, platform: 'darwin' })).toMatch(
      /Application Support\/Dash-dev$/,
    );
    expect(defaultDataDir({ realData: true, env: {}, platform: 'linux' })).toMatch(
      /\.config\/Dash$/,
    );
    expect(defaultDataDir({ env: { APPDATA: 'C:\\AppData' }, platform: 'win32' })).toMatch(
      /Dash-dev$/,
    );
    expect(defaultDataDir({ env: { DASH_USER_DATA_DIR: '/x' }, platform: 'darwin' })).toBe('/x');
  });
});
