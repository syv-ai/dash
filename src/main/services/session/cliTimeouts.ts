/** How long `claude --bg` and `claude respawn` may take. */
export const DISPATCH_TIMEOUT_MS = 60_000;

/** How long a listing and the quick verbs (stop, rm, logs) may take. */
export const LIST_TIMEOUT_MS = 15_000;

/**
 * How long a dispatch spends looking up its fresh job's session id after
 * `claude --bg` returned. Optional (the reconcile backfills a missing one),
 * so it is short and never eats into a start's deadline much.
 */
export const RESOLVE_SESSION_BUDGET_MS = 5_000;
