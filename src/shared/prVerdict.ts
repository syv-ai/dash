/** A reviewer and where their review stands. GitHub's states are approved /
 *  changes_requested / commented / pending; ADO's vote adds
 *  approved_with_suggestions / waiting / rejected. */
export interface PrReviewer {
  name: string;
  /** Their page on the forge; null where it has none (ADO). */
  url: string | null;
  state:
    | 'approved'
    | 'changes_requested'
    | 'commented'
    | 'pending'
    | 'approved_with_suggestions'
    | 'waiting'
    | 'rejected';
  /** Their review is required to merge (ADO's required reviewer). GitHub
   *  doesn't say per reviewer: code owners and branch protection decide. */
  required?: true;
  /** They declined to review (ADO); GitHub has no such answer. */
  declined?: true;
  /** A group or team asked to review, not one person. */
  group?: true;
}

/** Where a PR's review stands, at a glance: someone asked for changes, a
 *  required review is still to come or no one has approved yet, or it's
 *  approved. */
export type ReviewVerdict = 'changes_requested' | 'pending' | 'approved';

const APPROVING = new Set<PrReviewer['state']>(['approved', 'approved_with_suggestions']);
/** GitHub's change request; ADO's rejection and "waiting for author". */
const BLOCKING = new Set<PrReviewer['state']>(['changes_requested', 'rejected', 'waiting']);

/**
 * A PR's review verdict from its reviewers' states (GitHub's latest reviews,
 * ADO's votes), those who declined left out: changes requested if anyone
 * asked for them; else pending while a required reviewer hasn't approved;
 * else approved once anyone has; else pending while anyone is still asked.
 * Null with no one asked.
 */
export function reviewVerdict(reviewers: readonly PrReviewer[]): ReviewVerdict | null {
  const asked = reviewers.filter((r) => !r.declined);
  if (asked.some((r) => BLOCKING.has(r.state))) return 'changes_requested';
  if (asked.some((r) => r.required && !APPROVING.has(r.state))) return 'pending';
  if (asked.some((r) => APPROVING.has(r.state))) return 'approved';
  return asked.some((r) => r.state === 'pending') ? 'pending' : null;
}
