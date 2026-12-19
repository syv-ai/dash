import { beforeEach, describe, expect, it, vi } from 'vitest';

const broadcast = vi.hoisted(() => vi.fn());
vi.mock('@main/utils/broadcast', () => ({ broadcast }));
vi.mock('@main/claudeContract/claudeVersions', () => ({ claudeVersionFor: () => null }));
vi.mock('@main/claudeContract/driftReporter', () => ({ reportFindings: vi.fn() }));

import { RemoteControlService } from '../RemoteControlService';

const URL = 'https://claude.ai/code/session_abc';
let service: RemoteControlService;

beforeEach(() => {
  broadcast.mockClear();
  service = new RemoteControlService();
});

describe('a remote-control command typed by hand', () => {
  it('watches for its link as Dash’s own enable does', () => {
    for (const key of ['/', 'r', 'c', '\r']) service.onPtyInput('p1', key);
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
});
