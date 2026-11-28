import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { setTelemetryEnabled, telemetryStatus } from '../resources';

let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  telemetryStatus.clear();
  api = makeElectronApiMock({
    telemetryGetStatus: vi.fn(() =>
      Promise.resolve({ success: true, data: { enabled: true, envDisabled: true } }),
    ),
    telemetrySetEnabled: vi.fn(() => Promise.resolve({ success: true, data: null })),
  }) as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
});

describe('setTelemetryEnabled', () => {
  it('shows the switch at once and keeps what the environment says', async () => {
    await telemetryStatus.ensure('telemetry');
    setTelemetryEnabled(false);
    expect(telemetryStatus.get('telemetry').data).toEqual({ enabled: false, envDisabled: true });
  });

  it('tells main', () => {
    setTelemetryEnabled(false);
    expect(api.telemetrySetEnabled).toHaveBeenCalledWith(false);
  });
});
