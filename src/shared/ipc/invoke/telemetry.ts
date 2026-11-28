import type { IpcResponse, RendererErrorReport } from '../../types';
import type { Direct } from '../contract';

/** PostHog telemetry capture and opt-in/out. */
export interface TelemetryInvoke {
  'telemetry:capture': {
    method: 'telemetryCapture';
    params: [event: string, properties?: Record<string, unknown>];
    wire: [args: { event: string; properties?: Record<string, unknown> }];
    result: void;
  };
  'telemetry:exception': Direct<'telemetryException', [report: RendererErrorReport], void>;
  'telemetry:getStatus': Direct<
    'telemetryGetStatus',
    [],
    IpcResponse<{ enabled: boolean; envDisabled: boolean }>
  >;
  'telemetry:setEnabled': Direct<'telemetrySetEnabled', [enabled: boolean], IpcResponse<null>>;
}
