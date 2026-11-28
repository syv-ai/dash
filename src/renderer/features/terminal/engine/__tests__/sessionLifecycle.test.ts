import { describe, expect, it, vi } from 'vitest';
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

  it('a restart leaves an attach current but takes its PTY start over', () => {
    const life = new SessionLifecycle();
    const attach = life.begin('attach');
    life.begin('restart');
    expect(attach.current).toBe(true);
    expect(attach.ptyCurrent).toBe(false);
  });

  it('a later pane op, a reconnect and a detach make an earlier pane op stale', () => {
    const life = new SessionLifecycle();
    for (const later of ['attach', 'respawn', 'reattach', 'reconnect'] as const) {
      const respawn = life.begin('respawn');
      life.begin(later);
      expect(respawn.current).toBe(false);
    }
    const reattach = life.begin('reattach');
    life.detach();
    expect(reattach.current).toBe(false);
  });

  it('ptyStarted is set only through a token whose PTY start no restart overtook', () => {
    const life = new SessionLifecycle();
    const attach = life.begin('attach');
    const restart = life.begin('restart');
    life.setStarted(attach, true);
    expect(life.ptyStarted).toBe(false);
    life.setStarted(restart, true);
    expect(life.ptyStarted).toBe(true);
  });

  it('settled waits for the op in flight, or the timeout, whichever comes first', async () => {
    vi.useFakeTimers();
    const life = new SessionLifecycle();
    let finish!: () => void;
    void life.single('restart', () => new Promise<void>((r) => (finish = r)));
    let done = false;
    void life.settled('restart', 1000).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    finish();
    vi.useRealTimers();
  });

  it('a restart and a reconnect hold across later ops and a detach', () => {
    const life = new SessionLifecycle();
    const restart = life.begin('restart');
    const reconnect = life.begin('reconnect');
    life.begin('attach');
    life.detach();
    expect([restart.current, reconnect.current]).toEqual([true, true]);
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

describe('SessionLifecycle: ptyStarted', () => {
  it('is set only through a current token', () => {
    const life = new SessionLifecycle();
    const stale = life.begin('attach');
    const current = life.begin('attach');
    life.setStarted(stale, true);
    expect(life.ptyStarted).toBe(false);
    life.setStarted(current, true);
    expect(life.ptyStarted).toBe(true);
    life.stopped();
    expect(life.ptyStarted).toBe(false);
  });
});

describe('SessionLifecycle: single flight', () => {
  it('a second run while one is in flight joins it', async () => {
    const life = new SessionLifecycle();
    let runs = 0;
    let finish!: () => void;
    const run = () => {
      runs++;
      return new Promise<void>((r) => (finish = r));
    };
    const a = life.single('restart', run);
    const b = life.single('restart', run);
    expect(b).toBe(a);
    expect(life.inFlight('restart')).toBe(a);
    finish();
    await a;
    expect(life.inFlight('restart')).toBeUndefined();
    void life.single('restart', run);
    expect(runs).toBe(2);
    finish();
  });
});

describe('SessionLifecycle: busy', () => {
  it('busy is true during a restart, until its ready, and during a reconnect', async () => {
    const life = new SessionLifecycle();
    expect(life.busy).toBe(false);
    life.begin('attach');
    expect(life.busy).toBe(false);
    let finish!: () => void;
    const restart = life.single('restart', () => new Promise<void>((r) => (finish = r)));
    expect(life.busy).toBe(true);
    finish();
    await restart;
    expect(life.busy).toBe(false);
    life.awaitingReady = true;
    expect(life.busy).toBe(true);
    life.awaitingReady = false;
    life.reconnecting = true;
    expect(life.busy).toBe(true);
  });

  it('a detach clears the wait for ready but not a restart in flight', () => {
    const life = new SessionLifecycle();
    void life.single('restart', () => new Promise<void>(() => {}));
    life.awaitingReady = true;
    life.detach();
    expect(life.awaitingReady).toBe(false);
    expect(life.busy).toBe(true);
  });
});
