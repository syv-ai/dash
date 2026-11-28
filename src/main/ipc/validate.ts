import { z } from 'zod';
import { IpcError } from '@main/utils/errors';

// Re-exported so handlers get validation + error-response helpers from one place.
export { IpcError, errorResponse, ipcError } from '@main/utils/errors';

function formatIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

/**
 * One schema per wire argument of a channel, each parsing to what the contract
 * says crosses (an optional argument's schema accepts `undefined`).
 */
export type WireSchemas<Wire extends unknown[]> = {
  [K in keyof Wire]-?: z.ZodType<object extends Pick<Wire, K> ? Wire[K] | undefined : Wire[K]>;
};

/** What a handler gets: each schema's output. */
export type Parsed<S extends readonly unknown[]> = {
  -readonly [K in keyof S]: S[K] extends z.ZodType ? z.output<S[K]> : never;
};

/**
 * Validate an invoke channel's wire arguments, one schema each.
 * The parsed values (zod's output: defaults applied, a strict object's unknown keys
 * dropped), or an `IpcError` (`VALIDATION`) with a compact message. An argument
 * past the schemas is ignored, as a missing one is `undefined`.
 */
export function parseWire(
  channel: string,
  schemas: readonly z.ZodType[],
  raw: readonly unknown[],
): unknown[] {
  const list = schemas;
  const issues: string[] = [];
  const parsed = list.map((schema, i) => {
    const result = schema.safeParse(raw[i]);
    if (result.success) return result.data;
    const at = list.length > 1 ? `[${i}] ` : '';
    issues.push(at + formatIssues(result.error));
    return undefined;
  });
  if (issues.length) {
    throw new IpcError(`Invalid IPC arguments for ${channel}: ${issues.join('; ')}`, 'VALIDATION');
  }
  return parsed;
}
