import { beforeEach, describe, expect, it, vi } from 'vitest';

const broadcast = vi.hoisted(() => vi.fn());
vi.mock('@main/utils/broadcast', () => ({ broadcast }));
vi.mock('@main/claudeContract/claudeVersions', () => ({ claudeVersionFor: () => null }));
const reportFindings = vi.hoisted(() => vi.fn());
vi.mock('@main/claudeContract/driftReporter', () => ({ reportFindings }));

import { RemoteControlService } from '../RemoteControlService';

const URL = 'https://claude.ai/code/session_abc';
let service: RemoteControlService;

const typeRc = (ptyId: string) => {
  for (const key of ['/', 'r', 'c', '\r']) service.onPtyInput(ptyId, key);
};

beforeEach(() => {
  vi.useFakeTimers();
  broadcast.mockClear();
  reportFindings.mockClear();
  service = new RemoteControlService();
});

describe('a remote-control command typed by hand', () => {
  it('watches for its link as Dash’s own enable does', () => {
    typeRc('p1');
    service.onPtyData('p1', `Remote control: ${URL}\r\n`);
    expect(service.getState('p1')).toEqual({ url: URL, active: true });
    expect(broadcast).toHaveBeenCalledWith('pty:remoteControlChanged', {
      ptyId: 'p1',
      state: { url: URL, active: true },
    });
  });

  it('is not watched for in a line that is not the command', () => {
    service.onPtyInput('p1', 'explain https://claude.ai/code links\r');
    service.onPtyData('p1', URL);
    expect(service.getState('p1')).toBeNull();
  });

  it('times out quietly: no drift report and no state change', () => {
    typeRc('p1');
    vi.advanceTimersByTime(60_000);
    expect(reportFindings).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('starts no watch while the session already has its link', () => {
    typeRc('p1');
    service.onPtyData('p1', URL);
    broadcast.mockClear();
    typeRc('p1');
    service.onPtyData('p1', 'https://claude.ai/code/session_other');
    expect(service.getState('p1')).toEqual({ url: URL, active: true });
    expect(broadcast).not.toHaveBeenCalled();
  });
});
