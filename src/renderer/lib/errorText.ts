/**
 * A caught error as text to show: an `Error`'s message, or anything else as a
 * string (`fallback` instead, where the caller has better words for it).
 */
export function errorText(error: unknown, fallback?: string): string {
  if (error instanceof Error) return error.message;
  return fallback ?? String(error);
}
