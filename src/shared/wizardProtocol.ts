/**
 * Generic wire protocol between a main-side wizard and its renderer toast. A
 * feature defines its own `Show` (screens) and `Choice` (user picks) unions;
 * the envelope adds the lifecycle messages every feature shares.
 */

/** Messages from main to the toast. */
export type MainToView<Show> = Show | { type: 'progress'; text: string } | { type: 'shutdown' };

/** Messages from the toast to main. */
export type ViewToMain<Choice> =
  | Choice
  | { type: 'exit'; reason: 'user' | 'shutdown-ack' | 'error' }
  | { type: 'error'; message: string };

/**
 * Features the renderer auto-offers on task switch (via wizard:requestStart).
 * Registering a feature in main without listing it here means it can only be
 * started programmatically (e.g. the ports setup flow started by migrate).
 */
export const WIZARD_FEATURE_IDS = ['ports'] as const;
export type WizardFeatureId = (typeof WIZARD_FEATURE_IDS)[number];
