import { caught } from '@shared/caught';
import type { DiffComment } from '@shared/diffComments';
import type { PrRef, PrReviewComment, PrReviewSummary, PrVerdict, SubmitResult } from '@shared/pr';
import { prScope } from '@shared/prScope';
import { telemetryService } from '@main/services/telemetry';
import { anchorOf, isFileComment, isMoved, isOffPr, isPrDraft } from '@shared/diffComments';
import {
  diffCommentsRepo,
  type AgentDraft,
  type DiffCommentsRepo,
  emitDiffCommentsChanged,
} from '@main/services/comments';
import { reviewSummariesRepo, type ReviewSummariesRepo } from './reviewSummariesRepo';
import type { PrContext, ForgeProvider } from './types';

/** Where a write goes: the PR's adapter and the context to call it with. */
export interface WriteTarget<K extends keyof ForgeProvider> {
  adapter: Pick<ForgeProvider, K>;
  ctx: PrContext;
}
export type SubmitTarget = WriteTarget<'submit' | 'head'> & {
  /** The paths the PR changes now: what a comment on a whole file can be posted on. */
  prFiles: () => Promise<readonly string[]>;
};
export type ReplyTarget = WriteTarget<'reply'>;

/** A task's review of a PR, for the IPC handlers and the control API alike. A
 *  write made outside the editor (an agent's, a submit's) tells the editor; its
 *  own don't, as its store already holds them. */
export interface TaskReviews {
  /** The task's notes and comments on the PR. */
  drafts(taskId: string, pr: PrRef): DiffComment[];
  /** The task's notes and comments on every PR. */
  allDrafts(taskId: string): DiffComment[];
  /** One of the task's notes or comments on any PR, or undefined. */
  draft(taskId: string, id: string): DiffComment | undefined;
  saveAgentDraft(draft: AgentDraft): DiffComment;
  deleteAgentDrafts(taskId: string, ids: readonly string[]): void;
  getSummary(taskId: string, pr: PrRef): PrReviewSummary | null;
  /** Replace the draft summary; an empty body clears it. With `ifUnchangedSince`,
   *  only if it's still that version (see ReviewSummariesRepo.setSummary). */
  setSummary(taskId: string, pr: PrRef, summary: PrReviewSummary, ifUnchangedSince?: string): void;
  /** Post the task's comments (not its notes) with a verdict and summary; posted
   *  drafts are deleted. A line comment written on an older head is held back,
   *  and so is one on a whole file the PR doesn't change. A
   *  clean submit clears the summary; a refused write is the result's error. */
  submit(
    taskId: string,
    pr: PrRef,
    target: SubmitTarget,
    verdict: PrVerdict,
    body: string,
  ): Promise<SubmitResult>;
  /** Post a reply to thread `threadId` at once, outside any review, and delete its
   *  draft. Throws when the PR refuses. */
  reply(
    taskId: string,
    pr: PrRef,
    target: ReplyTarget,
    reply: { threadId: string; body: string; draftId?: string },
  ): Promise<PrReviewComment>;
}

export interface TaskReviewDeps {
  comments: DiffCommentsRepo;
  summaries: ReviewSummariesRepo;
  /** Tell an open diff editor the task's review drafts changed. */
  changed: (taskId: string) => void;
}

export function createTaskReviews({ comments, summaries, changed }: TaskReviewDeps): TaskReviews {
  const setSummary = (
    taskId: string,
    pr: PrRef,
    summary: PrReviewSummary,
    ifUnchangedSince?: string,
  ) => summaries.setSummary(taskId, pr.provider, pr.number, summary, ifUnchangedSince);
  return {
    drafts: (taskId, pr) => comments.listByScope(taskId, prScope(pr.provider, pr.number)),
    allDrafts: (taskId) => comments.listByTask(taskId).filter(isPrDraft),
    draft(taskId, id) {
      const c = comments.get(id);
      return c && c.taskId === taskId && isPrDraft(c) ? c : undefined;
    },
    saveAgentDraft(draft) {
      const saved = comments.upsertFromAgent(draft);
      changed(draft.taskId);
      return saved;
    },
    deleteAgentDrafts(taskId, ids) {
      if (ids.length === 0) return;
      comments.deleteByIds(ids);
      changed(taskId);
    },
    getSummary: (taskId, pr) => summaries.getSummary(taskId, pr.provider, pr.number),
    setSummary(taskId, pr, summary, ifUnchangedSince) {
      setSummary(taskId, pr, summary, ifUnchangedSince);
      if (summary.author === 'agent') changed(taskId);
    },
    async submit(taskId, pr, { adapter, ctx, prFiles }, verdict, body) {
      const drafts = comments.listPrDrafts(taskId, pr.provider, pr.number);
      const refused = (err: unknown) => {
        caught('taskReview.check', err);
        const why = err instanceof Error ? err.message : String(err);
        const message = `Couldn't check whether the PR changed since the comments were written, so nothing was posted: ${why}`;
        return { postedDraftIds: [], error: { kind: 'other' as const, message } };
      };
      let head = '';
      if (drafts.comments.some((c) => c.commit)) {
        try {
          head = await adapter.head(ctx, pr.number);
        } catch (err) {
          return refused(err);
        }
      }
      let files: ReadonlySet<string> = new Set();
      if (drafts.comments.some(isFileComment)) {
        try {
          files = new Set(await prFiles());
        } catch (err) {
          return refused(err);
        }
      }
      const held = (c: DiffComment) => isMoved(c, head) || isOffPr(c, files);
      const heldBack = drafts.comments.filter(held);
      const toPost = drafts.comments.filter((c) => !held(c));
      const heldBackDraftIds = heldBack.map((c) => c.id);
      // Everything held back and nothing else to say: there's no review to post.
      if (
        heldBack.length > 0 &&
        toPost.length === 0 &&
        drafts.replies.length === 0 &&
        !body.trim() &&
        verdict === 'comment'
      ) {
        return { postedDraftIds: [], heldBackDraftIds };
      }
      const result = await adapter.submit(ctx, pr.number, {
        verdict,
        body,
        comments: toPost.map((c) => ({
          draftId: c.id,
          path: c.filePath,
          ...anchorOf(c),
          body: c.text,
        })),
        replies: drafts.replies.map((c) => ({
          draftId: c.id,
          threadId: c.replyTo!,
          body: c.text,
        })),
      });
      if (result.postedDraftIds.length > 0) {
        comments.deleteByIds(result.postedDraftIds);
        changed(taskId);
      }
      if (!result.error) setSummary(taskId, pr, { body: '', author: 'user' });
      telemetryService.capture('pr_review_submitted', {
        provider: pr.provider,
        verdict,
        comment_count: toPost.length + drafts.replies.length,
        ok: !result.error,
      });
      return heldBack.length > 0 ? { ...result, heldBackDraftIds } : result;
    },
    async reply(taskId, pr, { adapter, ctx }, { threadId, body, draftId }) {
      const posted = await adapter.reply(ctx, pr.number, threadId, body);
      const draft = draftId ? comments.get(draftId) : undefined;
      if (draft && draft.taskId === taskId) comments.delete(draft.id);
      changed(taskId);
      return posted;
    },
  };
}

let instance: TaskReviews | null = null;

/** The app's task reviews, over its database. */
export function taskReviews(): TaskReviews {
  instance ??= createTaskReviews({
    comments: diffCommentsRepo(),
    summaries: reviewSummariesRepo(),
    changed: emitDiffCommentsChanged,
  });
  return instance;
}
