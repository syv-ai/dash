import { z } from 'zod';
import type { PrProvider } from '@shared/pr';
import { countBucket } from './telemetryBuckets';
import {
  isTelemetryEventName,
  type TelemetryEvent,
  type TelemetryEventName,
} from './telemetryEvent';

/** A count the renderer reports, bucketed here so its exact value never leaves main. */
const count = z.number().int().min(0).transform(countBucket);
const provider = z.enum(['github', 'ado'] satisfies PrProvider[]);

/**
 * The events the renderer may send, each with the only properties it may
 * carry (docs/telemetry.md): fixed enums and counts, never a string the
 * renderer made up, so nothing from a session (a comment, a name, a path)
 * can ride along. A property not listed is stripped; a value off its schema
 * drops the event.
 */
const RENDERER_EVENTS = new Map<TelemetryEventName, z.ZodType<TelemetryEvent['properties']>>([
  ['file_opened', z.object({})],
  ['project_switched', z.object({})],
  ['terminal_drawer_opened', z.object({})],
  ['task_finder_opened', z.object({})],
  ['sidebar_mode_changed', z.object({ mode: z.enum(['rail', 'narrow', 'expanded']) })],
  ['pr_opened', z.object({ provider })],
  ['branch_merged', z.object({ provider })],
  [
    'memory_warning_acted',
    z.object({
      source: z.enum(['warning', 'health_row']),
      task_count: count,
    }),
  ],
  ['review_comments_offered', z.object({ count })],
  ['review_comments_sent', z.object({ count })],
]);

/** A renderer event as main sends it, or null when the renderer may not send it as given. */
export function rendererEvent(event: string, properties: unknown = {}): TelemetryEvent | null {
  if (!isTelemetryEventName(event)) return null;
  const parsed = RENDERER_EVENTS.get(event)?.safeParse(properties);
  return parsed?.success ? { event, properties: parsed.data } : null;
}
