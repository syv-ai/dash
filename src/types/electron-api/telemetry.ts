import type { IpcResponse, RendererErrorReport } from '../../shared/types';

export type { RendererErrorReport };

/** PostHog telemetry capture and opt-in/out. */
export interface TelemetryApi {
  telemetryCapture: (event: string, properties?: Record<string, unknown>) => Promise<void>;
  telemetryException: (report: RendererErrorReport) => Promise<void>;
  telemetryGetStatus: () => Promise<IpcResponse<{ enabled: boolean; envDisabled: boolean }>>;
  telemetrySetEnabled: (enabled: boolean) => Promise<IpcResponse<void>>;
}
