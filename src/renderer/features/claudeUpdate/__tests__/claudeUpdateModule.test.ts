import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeUpdateState } from '@shared/types';
import {
  installWindow,
  makeElectronApiMock,
  mockSnapshots,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';

/* Main's Claude Code update state, and its toast: once per version per run, not mid-restart. */

const s = vi.hoisted(() => ({ setOpen: vi.fn(), offer: vi.fn() }));
vi.mock('@renderer/state/ui', () => ({
  useUi: { getState: () => ({ setClaudeUpdateOpen: s.setOpen }) },
}));
vi.mock('@renderer/platform/toast', () => ({ toast: { offer: s.offer } }));

const state = (version: string | null, outdated: number, phase = 'none') =>
  ({
    installedVersion: version,
    outdated: Array.from({ length: outdated }, (_, i) => `t${i}`),
    restart: { phase },
  }) as unknown as ClaudeUpdateState;

/** A fresh module, booted on main holding `held`; `push` is main's event. */
async function start(held?: ClaudeUpdateState) {
  vi.resetModules();
  installWindow(
    makeElectronApiMock({
      eventSnapshot: mockSnapshots(held ? { 'claudeUpdate:state': held } : {}),
    }),
  );
  const { bus, runInit } = await import('@renderer/platform');
  const { claudeUpdateModule } = await import('../module');
  const { useClaudeUpdate } = await import('../claudeUpdateStore');
  const stop = runInit(claudeUpdateModule.init);
  await vi.waitFor(() => expect(useClaudeUpdate.getState().state).not.toBeNull());
  return {
    bus,
    stop,
    useClaudeUpdate,
    push: (next: ClaudeUpdateState) => bus.emit('claudeUpdate:state', next),
  };
}

let stop: () => void = () => {};
beforeEach(() => s.offer.mockClear());
afterEach(() => {
  stop();
  resetWindow();
});

describe('claudeUpdateModule', () => {
  it('holds main’s first read and each push', async () => {
    const booted = await start(state('2.1', 0));
    stop = booted.stop;
    expect(booted.useClaudeUpdate.getState().state).toEqual(state('2.1', 0));
    booted.push(state('2.2', 0));
    expect(booted.useClaudeUpdate.getState().state).toEqual(state('2.2', 0));
  });

  it('offers a restart once per version, when sessions lag behind it', async () => {
    const booted = await start();
    stop = booted.stop;
    booted.push(state('2.1', 0));
    expect(s.offer).not.toHaveBeenCalled();
    booted.push(state('2.1', 2));
    booted.push(state('2.1', 3));
    expect(s.offer).toHaveBeenCalledTimes(1);
    expect(s.offer.mock.calls[0]![0]).toBe('Claude Code 2.1 is installed');
    booted.push(state('2.2', 1));
    expect(s.offer).toHaveBeenCalledTimes(2);
  });

  it('waits while a restart is under way', async () => {
    const booted = await start();
    stop = booted.stop;
    booted.push(state('2.1', 2, 'restarting'));
    expect(s.offer).not.toHaveBeenCalled();
    booted.push(state('2.1', 2));
    expect(s.offer).toHaveBeenCalledTimes(1);
  });

  it('a state main holds at boot is offered, and the action opens the dialog', async () => {
    const booted = await start(state('2.1', 1));
    stop = booted.stop;
    expect(s.offer).toHaveBeenCalledTimes(1);
    s.offer.mock.calls[0]![1].action.onClick();
    expect(s.setOpen).toHaveBeenCalledWith(true);
  });

  it('unsubscribes on teardown', async () => {
    const booted = await start();
    booted.stop();
    expect(booted.bus.counts()['claudeUpdate:state']).toBeUndefined();
  });
});
