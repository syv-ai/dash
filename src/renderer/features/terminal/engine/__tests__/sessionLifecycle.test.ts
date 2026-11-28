import { describe, expect, it } from 'vitest';
import { SessionLifecycle } from '../sessionLifecycle';

describe('SessionLifecycle: tokens', () => {
  it('a later attach makes the earlier attach token stale', () => {
    const life = new SessionLifecycle();
    const first = life.begin('attach');
    expect(first.current).toBe(true);
    const second = life.begin('attach');
    expect(first.current).toBe(false);
    expect(second.current).toBe(true);
  });

  it('Today: a restart does not make an attach token stale', () => {
    const life = new SessionLifecycle();
    const attach = life.begin('attach');
    life.begin('restart');
    expect(attach.current).toBe(true);
  });

  it('a restart, respawn, reattach or reconnect stays current until dispose', () => {
    const life = new SessionLifecycle();
    const tokens = (['restart', 'respawn', 'reattach', 'reconnect'] as const).map((op) =>
      life.begin(op),
    );
    life.begin('restart');
    life.begin('attach');
    expect(tokens.map((t) => t.current)).toEqual([true, true, true, true]);
  });

  it('dispose makes every token stale', () => {
    const life = new SessionLifecycle();
    const tokens = (['attach', 'restart', 'respawn', 'reattach', 'reconnect'] as const).map((op) =>
      life.begin(op),
    );
    life.dispose();
    expect(life.disposed).toBe(true);
    expect(tokens.map((t) => t.current)).toEqual([false, false, false, false, false]);
    expect(life.begin('attach').current).toBe(false);
  });

  it('a token names its op', () => {
    expect(new SessionLifecycle().begin('respawn').op).toBe('respawn');
  });
});

describe('SessionLifecycle: busy', () => {
  it('busy is true during restart and reconnect only', () => {
    const life = new SessionLifecycle();
    expect(life.busy).toBe(false);
    life.begin('attach');
    life.ptyStarted = true;
    expect(life.busy).toBe(false);
    life.restarting = true;
    expect(life.busy).toBe(true);
    life.restarting = false;
    life.reconnecting = true;
    expect(life.busy).toBe(true);
    life.reconnecting = false;
    expect(life.busy).toBe(false);
  });
});
