import { beforeEach, describe, expect, it, vi } from 'vitest';

const broadcast = vi.hoisted(() => vi.fn());
vi.mock('@main/utils/broadcast', () => ({ broadcast }));
vi.mock('@main/claudeContract/claudeVersions', () => ({ claudeVersionFor: () => null }));
vi.mock('@main/db', () => ({
  databaseService: { getTaskRemoteControl: () => null, setTaskRemoteControl: () => {} },
}));
const reportFindings = vi.hoisted(() => vi.fn());
vi.mock('@main/claudeContract/driftReporter', () => ({ reportFindings }));

import { RemoteControlService } from '../RemoteControlService';

const URL = 'https://claude.ai/code/session_abc';
const NONE = new Set<string>();
let service: RemoteControlService;

beforeEach(() => {
  vi.useFakeTimers();
  broadcast.mockClear();
  reportFindings.mockClear();
  service = new RemoteControlService();
});

describe('a listing’s links', () => {
  it('turn a task on, once', () => {
    service.update(new Map([['t1', URL]]), NONE);
    service.update(new Map([['t1', URL]]), NONE);
    expect(service.getAllStates()).toEqual({ t1: { url: URL } });
    expect(broadcast).toHaveBeenCalledExactlyOnceWith('pty:remoteControlChanged', {
      ptyId: 't1',
      state: { url: URL },
    });
  });

  it('turn a task off when its link is gone', () => {
    service.update(new Map([['t1', URL]]), NONE);
    service.update(new Map(), NONE);
    expect(service.getAllStates()).toEqual({});
    expect(broadcast).toHaveBeenLastCalledWith('pty:remoteControlChanged', {
      ptyId: 't1',
      state: null,
    });
  });

  it('leave a task the listing can’t speak for as it was', () => {
    service.update(new Map([['t1', URL]]), NONE);
    service.update(new Map(), new Set(['t1']));
    expect(service.getAllStates()).toEqual({ t1: { url: URL } });
  });

  it('carry a new link when remote control comes on again', () => {
    const next = 'https://claude.ai/code/session_def';
    service.update(new Map([['t1', URL]]), NONE);
    service.update(new Map([['t1', next]]), NONE);
    expect(service.getAllStates()).toEqual({ t1: { url: next } });
  });
});

describe('Dash’s own enable', () => {
  it('reports drift when no link follows in time', () => {
    service.expectLink('t1');
    vi.advanceTimersByTime(15_000);
    expect(reportFindings).toHaveBeenCalledWith(
      'remote-control',
      [{ kind: 'missing-field', path: 'bridgeSessionId' }],
      null,
    );
  });

  it('reports nothing once the link arrives', () => {
    service.expectLink('t1');
    service.update(new Map([['t1', URL]]), NONE);
    vi.advanceTimersByTime(60_000);
    expect(reportFindings).not.toHaveBeenCalled();
  });
});
