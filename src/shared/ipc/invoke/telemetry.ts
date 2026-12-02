import type { IpcResponse } from '../../ipcResponse';
import type { RendererErrorReport } from '../../telemetry';
import type { Invoke } from '../contract';

/** PostHog telemetry capture and opt-in/out. */
export interface TelemetryInvoke {
  'telemetry:capture': Invoke<
    'telemetryCapture',
    [event: string, properties?: Record<string, unknown>],
    IpcResponse<void>
  >;
  'telemetry:exception': Invoke<
    'telemetryException',
    [report: RendererErrorReport],
    IpcResponse<void>
  >;
  'telemetry:getStatus': Invoke<
    'telemetryGetStatus',
    [],
    IpcResponse<{
      enabled: boolean;
      envDisabled: boolean;
      /** A dev run on the installed app's data (`--real-data`), which never sends. */
      realData: boolean;
    }>
  >;
  'telemetry:setEnabled': Invoke<'telemetrySetEnabled', [enabled: boolean], IpcResponse>;
}
