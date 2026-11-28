import { z } from 'zod';
import { IpcError } from '@main/utils/errors';

// Re-exported so handlers get validation + error-response helpers from one place.
export { IpcError, errorResponse, ipcError } from '@main/utils/errors';

/**
 * Runtime validation for IPC handler arguments.
 *
 * The renderer/main IPC boundary is typed (`@shared/ipc`) but the types are
 * erased at runtime — a malformed or unexpected payload would otherwise flow
 * straight into services. These helpers validate the raw arguments against a
 * zod schema at the boundary so handlers operate on known-good, typed values.
 */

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
 * Validate an invoke channel's wire arguments, one schema each, and answer the
 * parsed values (zod's output: defaults applied, unknown keys of a strict
 * object dropped). On failure throws an `IpcError` (code `VALIDATION`) with a
 * compact, readable message, which `handle` answers through `errorResponse`.
 * An argument past the schemas is ignored, as a missing one is `undefined`.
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

/**
 * Validate `raw` for a fire-and-forget (`ipcMain.on`) channel, which has no
 * caller to throw back to. Returns the typed value, or `undefined` (logging the
 * reason) when validation fails so the handler can drop the message.
 */
export function parseArgsSafe<T>(
  channel: string,
  schema: z.ZodType<T>,
  raw: unknown,
): T | undefined {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  console.error(`[ipc] dropping ${channel}: ${formatIssues(result.error)}`);
  return undefined;
}
