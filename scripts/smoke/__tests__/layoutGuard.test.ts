import { describe, expect, it } from 'vitest';
import { CHANGED, judge } from '../layoutGuard.mjs';

const found = { sidebar: 250, changes: 361, task: 't1', editor: 'none', listFolded: false };

describe('judge', () => {
  it('passes a group that leaves the layout as it found it, a pixel of rounding aside', () => {
    const { ok, says } = judge(found, { ...found, sidebar: 251 });
    expect(ok).toBe(true);
    expect(says).toBe('leaves the layout as it found it');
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
