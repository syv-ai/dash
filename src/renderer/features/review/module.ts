import { installPrOutcomeTelemetry } from './prOutcomeTelemetry';
import type { StoreModule } from '@renderer/platform';

/** The review boot module. Its first tenant: PR outcome telemetry; PR detection and the poller join it in 7.2 and 9.3. */
export const reviewModule: StoreModule = {
  name: 'review',
  after: ['projects'],
  init: ({ add }) => add(installPrOutcomeTelemetry()),
};
