export { emitDiffCommentsChanged } from './diffCommentEvents';
export { DraftConflictError, diffCommentsRepo } from './diffCommentsRepo';
/** @internal Test seam: other modules' tests build the repo on their own database. */
export { createDiffCommentsRepo } from './diffCommentsRepo';
export type { AgentDraft, DiffCommentsRepo } from './diffCommentsRepo';
