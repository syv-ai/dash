import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { setTelemetryEnabled, telemetryStatus } from '../resources';

let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  telemetryStatus.clear();
  api = makeElectronApiMock({
    'telemetry:getStatus': vi.fn(() =>
      Promise.resolve({
        success: true,
        data: { enabled: true, envDisabled: true, realData: false },
      }),
    ),
    'telemetry:setEnabled': vi.fn(() => Promise.resolve({ success: true, data: null })),
  }) as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
});

const stops: Array<() => void> = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('setTelemetryEnabled', () => {
  it('shows the switch at once and keeps what the environment says', async () => {
    await telemetryStatus.ensure('telemetry');
    setTelemetryEnabled(false);
    expect(telemetryStatus.get('telemetry').data).toEqual({
      enabled: false,
      envDisabled: true,
      realData: false,
    });
  });

  it("once main has the change, main's status is read back", async () => {
    // Clicked before the first read: main says the environment turned it off.
    stops.push(telemetryStatus.subscribe('telemetry', () => {}));
    setTelemetryEnabled(true);
    await settled();
    expect(telemetryStatus.get('telemetry').data).toEqual({
      enabled: true,
      envDisabled: true,
      realData: false,
    });
  });

  it('a write main refused shows what main has', async () => {
    api['telemetry:setEnabled'] = vi.fn(() => Promise.reject(new Error('down')));
    stops.push(telemetryStatus.subscribe('telemetry', () => {}));
    await settled();
    setTelemetryEnabled(false);
    await settled();
    expect(telemetryStatus.get('telemetry').data?.enabled).toBe(true);
  });

  it('tells main', () => {
    setTelemetryEnabled(false);
    expect(api['telemetry:setEnabled']).toHaveBeenCalledWith(false);
  });
});
