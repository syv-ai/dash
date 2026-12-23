import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHANGED, judge, layoutGuard } from '../layoutGuard.mjs';

const found = {
  sidebar: 250,
  changes: 361,
  task: 't1',
  editor: 'none',
  listFolded: false,
  sidebarCollapsed: false,
};

describe('judge', () => {
  it('passes a group that leaves the layout as it found it, a pixel of rounding aside, and prints it', () => {
    const { ok, says } = judge(found, { ...found, sidebar: 251 });
    expect(ok).toBe(true);
    expect(says).toContain('as it found it');
    expect(says).toContain('"sidebar":251');
  });

  it('fails a change the group does not declare, naming it', () => {
    const { ok, says } = judge(found, { ...found, listFolded: true });
    expect(ok).toBe(false);
    expect(says).toContain('listFolded false → true');
  });

  it('says what a declared change was, not that the layout is as found', () => {
    const { ok, says } = judge(found, { ...found, task: 't2' }, { task: 't2' });
    expect(ok).toBe(true);
    expect(says).toContain('task t1 → t2');
    expect(says).not.toContain('as it found it');
  });

  it('fails a declared key that ends at another value', () => {
    expect(judge(found, { ...found, task: 't3' }, { task: 't2' }).ok).toBe(false);
    expect(judge(found, found, { task: 't2' }).ok).toBe(false);
  });

  it('passes a declared end value the group already started at', () => {
    expect(judge(found, found, { task: 't1' }).ok).toBe(true);
  });

  it('fails a key declared to change that no longer does', () => {
    expect(judge(found, { ...found, changes: 500 }, { changes: CHANGED }).ok).toBe(true);
    expect(judge(found, found, { changes: CHANGED }).ok).toBe(false);
  });
});

describe('layoutGuard', () => {
  type State = { motion: string | null; layout: typeof found };
  let state: State;
  let failures: string[];
  let checked: string[];
  const run = vi.fn(async () => {});

  const guard = (wanted = true) =>
    layoutGuard(
      {
        inPage: async () => structuredClone(state),
        check: (ok: unknown, what: string) => {
          checked.push(what);
          if (!ok) failures.push(what);
          return Boolean(ok);
        },
      },
      () => wanted,
    );

  beforeEach(() => {
    vi.useFakeTimers();
    state = { motion: null, layout: { ...found } };
    failures = [];
    checked = [];
    run.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('neither runs nor judges a group the run does not want', async () => {
    await guard(false)('rail', run);
    expect(run).not.toHaveBeenCalled();
    expect(checked).toEqual([]);
  });

  it('judges the layout a motion ends in, not one it passes through', async () => {
    run.mockImplementation(async () => {
      state = { motion: 'easing', layout: { ...found, sidebar: 120 } };
      setTimeout(() => (state = { motion: null, layout: { ...found } }), 2000);
    });
    const done = guard()('rail', run);
    await vi.runAllTimersAsync();
    await done;
    expect(checked).toHaveLength(1);
    expect(failures).toEqual([]);
  });

  it('fails a layout that never settles, saying after which group', async () => {
    run.mockImplementation(async () => {
      state.motion = 'held';
    });
    const done = guard()('rail', run);
    await vi.runAllTimersAsync();
    await done;
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('after rail: the layout did not settle');
  });

  it('throws on a key the layout does not have, before the group runs', async () => {
    await expect(guard()('rail', run, { leaves: { sidebr: CHANGED } })).rejects.toThrow('sidebr');
    expect(run).not.toHaveBeenCalled();
  });

  it('fails a group from the project list once, and does not run it, with the app sidebar on its rail', async () => {
    state.layout.sidebarCollapsed = true;
    const done = guard()('switching', run, { fromProjects: true });
    await vi.runAllTimersAsync();
    await done;
    expect(run).not.toHaveBeenCalled();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('app sidebar was left on its rail');
  });
});
