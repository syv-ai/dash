import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeUpdateState } from '@shared/types';

/* The Claude Code update toast: once per version per run, not mid-restart. */

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    runtime: createStore(() => ({ claudeUpdate: null as ClaudeUpdateState | null })),
    setOpen: vi.fn(),
    offer: vi.fn(),
  };
});
vi.mock('@renderer/state/runtime', () => ({ useRuntime: s.runtime }));
vi.mock('@renderer/state/ui', () => ({
  useUi: { getState: () => ({ setClaudeUpdateOpen: s.setOpen }) },
}));
vi.mock('@renderer/platform/toast', () => ({ toast: { offer: s.offer } }));

const { runInit } = await import('@renderer/platform');
const { claudeUpdateModule } = await import('../module');

const state = (version: string | null, outdated: number, phase = 'none') =>
  ({
    installedVersion: version,
    outdated: Array.from({ length: outdated }, (_, i) => `t${i}`),
    restart: { phase },
  }) as unknown as ClaudeUpdateState;

let stop: () => void;
beforeEach(() => {
  s.offer.mockClear();
  s.runtime.setState({ claudeUpdate: null });
});
afterEach(() => stop());

describe('claudeUpdateModule', () => {
  it('offers a restart once per version, when sessions lag behind it', () => {
    stop = runInit(claudeUpdateModule.init);
    s.runtime.setState({ claudeUpdate: state('2.1', 0) });
    expect(s.offer).not.toHaveBeenCalled();
    s.runtime.setState({ claudeUpdate: state('2.1', 2) });
    s.runtime.setState({ claudeUpdate: state('2.1', 3) });
    expect(s.offer).toHaveBeenCalledTimes(1);
    expect(s.offer.mock.calls[0]![0]).toBe('Claude Code 2.1 is installed');
    s.runtime.setState({ claudeUpdate: state('2.2', 1) });
    expect(s.offer).toHaveBeenCalledTimes(2);
  });

  it('waits while a restart is under way', () => {
    stop = runInit(claudeUpdateModule.init);
    s.runtime.setState({ claudeUpdate: state('2.1', 2, 'restarting') });
    expect(s.offer).not.toHaveBeenCalled();
    s.runtime.setState({ claudeUpdate: state('2.1', 2) });
    expect(s.offer).toHaveBeenCalledTimes(1);
  });

  it('a state already there at boot is offered, and the action opens the dialog', () => {
    s.runtime.setState({ claudeUpdate: state('2.1', 1) });
    stop = runInit(claudeUpdateModule.init);
    expect(s.offer).toHaveBeenCalledTimes(1);
    s.offer.mock.calls[0]![1].action.onClick();
    expect(s.setOpen).toHaveBeenCalledWith(true);
  });
});
