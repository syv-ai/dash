import { create } from 'zustand';
import type {
  DiffComment,
  DiffCommentKind,
  PrProvider,
  PrReactionContent,
  PrRef,
  PrReview,
  PrReviewComment,
  PrReviewSummary,
  PrVerdict,
  PrWriteError,
} from '@shared/types';
import { toggleReaction } from '@shared/prReactions';
import { generalReplyBody } from '@shared/prGeneralReply';
import { bus, ipc, toast } from '@renderer/platform';
import { editPrReview, prKey, reloadPrReview, type PrTarget } from './prStore';

/** A general reply still posting (`replyGeneral`), shown before the PR has it. */
export const isPendingComment = (c: Pick<PrReviewComment, 'id'>): boolean =>
  c.id.startsWith('pending:');

/** The key of a project's PR in `kindPicks`. */
export const kindPickKey = (projectId: string, pr: PrRef): string =>
  `${projectId}\0${prKey(pr.provider, pr.number)}`;

/** The key of a task's review of a PR. */
export const reviewKey = (taskId: string, provider: PrProvider, number: number): string =>
  `${taskId}:${prKey(provider, number)}`;

/** Where a reply on the own PR posts from: the task that drafted it, its
 *  project and checkout, and the PR. */
export interface ReplyPoster {
  projectId: string;
  cwd: string;
  taskId: string;
  review: Pick<PrReview, 'provider' | 'number'>;
}

/** `posted`: drafts that reached the PR before the error (ADO posts one at a time). */
/** `heldBack`: line comments a submit kept as drafts, written on an older head of the
 *  PR; `posted`: the drafts that reached it. */
export type PrWriteResult =
  | { ok: true; heldBack?: number; posted?: number }
  | { ok: false; error: PrWriteError; posted?: number };

/**
 * A task's review of a PR, beside the PR itself (`prStore` holds that): the
 * files it marked viewed, its draft summary, the composer's kind, what is
 * posting; and the writes to the PR, each shown in the cached review at once.
 */
interface ReviewSessionState {
  /** Per task and PR (`reviewKey`): the files marked viewed, path → the head
   *  blob they were viewed at (`isViewed` says whether a mark still holds).
   *  Absent until loaded. */
  viewed: Record<string, Record<string, string>>;
  /** Per project PR (`kindPickKey`): what the person last picked in the
   *  composer there, kept for the session (in memory only). */
  kindPicks: Record<string, DiffCommentKind>;
  /** Remember the composer's kind for a PR. */
  pickKind: (projectId: string, pr: PrRef, kind: DiffCommentKind) => void;
  /** Per task and PR (`reviewKey`): the draft summary, the review's PR-level
   *  comment. Null when there is none; absent until loaded. */
  summaries: Record<string, PrReviewSummary | null>;
  /** Fetch a task's review of a PR: its summary. Components read it through
   *  `prSync`, which calls this. */
  loadReview: (taskId: string, provider: PrProvider, number: number) => Promise<void>;
  /** Refetch each loaded summary of the task, after an agent changed it. */
  refreshSummaries: (taskId: string) => Promise<void>;
  /** Fetch the files of a PR the task marked viewed. */
  loadViewed: (taskId: string, provider: PrProvider, number: number) => Promise<void>;
  /** Fetch what of the task's review of a PR has not come from main yet (a
   *  load that failed). What the person did meanwhile, a mark or a summary
   *  typed, is no load: it does not stand in for main's. */
  loadMissing: (taskId: string, provider: PrProvider, number: number) => void;
  /** Mark a file viewed at `blob` (null unmarks it): shown at once, saved behind. */
  setViewed: (
    taskId: string,
    provider: PrProvider,
    number: number,
    path: string,
    blob: string | null,
  ) => void;
  /** The person's edit: shown at once, saved shortly after they stop typing. */
  setSummary: (taskId: string, provider: PrProvider, number: number, body: string) => void;
  /** Resolve or reactivate a thread: shown at once, undone if the PR refuses. */
  setResolved: (
    projectId: string,
    cwd: string,
    review: Pick<PrReview, 'provider' | 'number'>,
    threadId: string,
    resolved: boolean,
  ) => Promise<PrWriteResult>;
  /**
   * Give (`on`) or take back the viewer's reaction on a comment (a thread's
   * or the conversation's): shown at once, undone if the PR refuses.
   */
  react: (
    projectId: string,
    cwd: string,
    review: Pick<PrReview, 'provider' | 'number'>,
    commentId: string,
    content: PrReactionContent,
    on: boolean,
  ) => Promise<PrWriteResult>;
  /** Draft replies being posted, by id. */
  posting: Record<string, true>;
  /**
   * Post a draft reply to its thread at once (the own PR's Post reply), and
   * resolve the thread too with `resolve`. Main deletes the draft once
   * posted; the reply joins its thread here. `posted: 1` on an error: the
   * reply went, the resolve didn't. A draft already posting is left alone.
   */
  postReply: (
    poster: ReplyPoster,
    draft: Pick<DiffComment, 'id' | 'replyTo' | 'text'>,
    resolve: boolean,
  ) => Promise<PrWriteResult>;
  /**
   * Reply to general comment `to` (the PR's conversation) at once, on the
   * person's Post reply: shown at the conversation's end straight away (as
   * it will post: quoted on GitHub), swapped for the posted comment, taken
   * out again if the PR refuses. Pending under `posting[to.id]`; a second
   * reply while one posts is left alone.
   */
  replyGeneral: (
    projectId: string,
    cwd: string,
    review: Pick<PrReview, 'provider' | 'number' | 'capabilities'>,
    to: PrReviewComment,
    text: string,
  ) => Promise<PrWriteResult>;
  /** Submit the task's drafts for the PR with a verdict; refetches the review
   *  when anything reached the PR, and drops the summary when everything did
   *  (drafts written on an older head are held back, as drafts). */
  submit: (
    projectId: string,
    cwd: string,
    taskId: string,
    review: Pick<PrReview, 'provider' | 'number'>,
    verdict: PrVerdict,
    body: string,
  ) => Promise<PrWriteResult>;
}

const ipcError = (message: string): PrWriteError => ({ kind: 'other', message });

/**
 * `list` with `comment` in the place of the one it stands for (`was`, or one
 * with its own id), or at the end: a write applied again over a poll that
 * already has it, or lost it, shows it once.
 */
function putComment(
  list: PrReviewComment[],
  comment: PrReviewComment,
  was: string = comment.id,
): PrReviewComment[] {
  const mine = (c: PrReviewComment) => c.id === was || c.id === comment.id;
  const at = list.findIndex(mine);
  if (at < 0) return [...list, comment];
  return list.flatMap((c, i) => (i === at ? [comment] : mine(c) ? [] : [c]));
}

export const useReviewSession = create<ReviewSessionState>((set, get) => {
  const flip = (target: PrTarget, threadId: string, resolved: boolean) =>
    editPrReview(target, (review) => ({
      ...review,
      threads: review.threads.map((t) => (t.id === threadId ? { ...t, resolved } : t)),
    }));

  const appendComment = (target: PrTarget, threadId: string, comment: PrReviewComment) =>
    editPrReview(target, (review) => ({
      ...review,
      threads: review.threads.map((t) =>
        t.id === threadId ? { ...t, comments: putComment(t.comments, comment) } : t,
      ),
    }));
  /** Swap comment `commentId` (in a thread or the conversation) for `fn` of it. */
  const mapComment = (
    target: PrTarget,
    commentId: string,
    fn: (c: PrReviewComment) => PrReviewComment,
  ) =>
    editPrReview(target, (review) => {
      const each = (list: PrReviewComment[]) => list.map((c) => (c.id === commentId ? fn(c) : c));
      return {
        ...review,
        threads: review.threads.map((t) =>
          t.comments.some((c) => c.id === commentId) ? { ...t, comments: each(t.comments) } : t,
        ),
        conversation: each(review.conversation),
      };
    });
  /** Put `fn` of the PR's conversation in its place. */
  const mapConversation = (target: PrTarget, fn: (list: PrReviewComment[]) => PrReviewComment[]) =>
    editPrReview(target, (review) => ({ ...review, conversation: fn(review.conversation) }));
  const setPosting = (id: string, on: boolean) => {
    const posting = { ...get().posting };
    if (on) posting[id] = true;
    else delete posting[id];
    set({ posting });
  };

  const putSummary = (key: string, summary: PrReviewSummary | null) =>
    set({ summaries: { ...get().summaries, [key]: summary } });
  // Saves waiting for the person to stop typing, per review key.
  const pendingSaves = new Map<string, ReturnType<typeof setTimeout>>();
  /** Per review, the stored summary's version ('' for none) the person's typing
   *  builds on: a save from it doesn't overwrite what the agent wrote since. */
  const summaryBase = new Map<string, string>();
  /** Per review, the person's summary text not yet saved: a reload doesn't
   *  replace it. */
  const unsaved = new Map<string, string>();

  /** Per review, the save in flight: the next waits for it, so it builds on the
   *  version the person's own save got back, not one it moved past. */
  const summaryQueues = new Map<string, Promise<void>>();
  /** Per review, bumped by a conflict: a save queued before it was typed on
   *  the text the person has just been told was refused, so it is dropped. */
  const summaryEpochs = new Map<string, number>();

  /**
   * Save the person's summary, after any save of it still in flight, built on
   * `since`: a version, 'base' (the one the last save or load left), or null
   * (regardless). If the agent rewrote it since, nothing is overwritten: the
   * summary shows the agent's, as a draft the agent changed does, and one
   * sticky toast per review offers the person's text back (its ✕ keeps theirs).
   */
  const saveSummary = (
    taskId: string,
    provider: PrProvider,
    number: number,
    body: string,
    since: string | 'base' | null,
  ): Promise<void> => {
    const key = reviewKey(taskId, provider, number);
    const epoch = summaryEpochs.get(key) ?? 0;
    const cancelPending = () => {
      clearTimeout(pendingSaves.get(key));
      pendingSaves.delete(key);
    };
    const write = async () => {
      if ((summaryEpochs.get(key) ?? 0) !== epoch) return;
      // Before the stored summary has loaded, build on "none": one the agent
      // already wrote isn't overwritten unseen.
      const version = since === 'base' ? (summaryBase.get(key) ?? '') : since;
      try {
        const resp = await ipc().prReviewSetSummary({
          taskId,
          provider,
          number,
          body,
          ...(version === null ? {} : { ifUnchangedSince: version }),
        });
        if (resp.success) {
          summaryBase.set(key, resp.data?.updatedAt ?? '');
          // Typing since this save was sent is still unsaved.
          if (unsaved.get(key) === body) unsaved.delete(key);
          return;
        }
        if (resp.code !== 'CONFLICT') return;
        const theirs = (resp.data as PrReviewSummary | null | undefined) ?? null;
        const said = theirs?.body ?? '';
        const mine = unsaved.get(key) ?? body;
        summaryEpochs.set(key, epoch + 1);
        cancelPending();
        unsaved.delete(key);
        putSummary(key, theirs);
        summaryBase.set(key, theirs?.updatedAt ?? '');
        toast.offer('The agent rewrote the review summary while you were writing it.', {
          key: `summary-conflict-${key}`,
          sticky: true,
          description: said
            ? `Theirs: ${said.length > 80 ? `${said.slice(0, 80)}…` : said}`
            : 'They cleared it.',
          action: {
            label: 'Use mine',
            onClick: () => {
              cancelPending();
              unsaved.set(key, mine);
              putSummary(key, { body: mine, author: 'user' });
              // Over the version shown: an agent write since offers again.
              void saveSummary(taskId, provider, number, mine, theirs?.updatedAt ?? '');
            },
          },
        });
      } catch {
        /* stays as typed; the next edit saves again */
      }
    };
    // With nothing in flight for the review, write now; otherwise after the last one.
    const prev = summaryQueues.get(key);
    const queued = prev ? prev.then(write) : write();
    summaryQueues.set(key, queued);
    void queued.finally(() => {
      if (summaryQueues.get(key) === queued) summaryQueues.delete(key);
    });
    return queued;
  };

  /** The review keys whose marks and summary came from main: apart from the
   *  ones present, which a mark or typing before a failed load also makes. */
  const loaded = { viewed: new Set<string>(), summaries: new Set<string>() };
  /** Per review, how many marks the person made: stamps a read of the marks
   *  asked before one (N2, D104), as review mode's `ask`/`settle` do. */
  const marksMade = new Map<string, number>();

  const loadSummary = async (taskId: string, provider: PrProvider, number: number) => {
    const key = reviewKey(taskId, provider, number);
    try {
      const resp = await ipc().prReviewGetSummary({ taskId, provider, number });
      // An edit not yet saved wins over what main had.
      if (resp.success && !unsaved.has(key)) {
        putSummary(key, resp.data ?? null);
        summaryBase.set(key, resp.data?.updatedAt ?? '');
        loaded.summaries.add(key);
      }
    } catch {
      /* stays as it was */
    }
  };

  return {
    viewed: {},
    kindPicks: {},
    summaries: {},
    posting: {},

    pickKind: (projectId, pr, kind) =>
      set({ kindPicks: { ...get().kindPicks, [kindPickKey(projectId, pr)]: kind } }),

    loadReview: (taskId, provider, number) => loadSummary(taskId, provider, number),

    refreshSummaries: async (taskId) => {
      const loads = Object.keys(get().summaries).flatMap((key) => {
        const [t, provider, number] = key.split(':');
        return t === taskId ? [loadSummary(t, provider as PrProvider, Number(number))] : [];
      });
      await Promise.all(loads);
    },

    setSummary: (taskId, provider, number, body) => {
      const key = reviewKey(taskId, provider, number);
      putSummary(key, { body, author: 'user' });
      unsaved.set(key, body);
      clearTimeout(pendingSaves.get(key));
      pendingSaves.set(
        key,
        setTimeout(() => {
          pendingSaves.delete(key);
          void saveSummary(taskId, provider, number, body, 'base');
        }, 400),
      );
    },

    loadViewed: async (taskId, provider, number) => {
      const key = reviewKey(taskId, provider, number);
      const asked = marksMade.get(key) ?? 0;
      try {
        const resp = await ipc().prReviewViewed({ taskId, provider, number });
        // Asked before a mark made since, so it may lack it: ask again. The
        // mark's write went first, and main answers in the order asked.
        if ((marksMade.get(key) ?? 0) !== asked) return get().loadViewed(taskId, provider, number);
        if (resp.success && resp.data) {
          set({ viewed: { ...get().viewed, [key]: resp.data } });
          loaded.viewed.add(key);
        }
      } catch {
        /* stays as it was */
      }
    },

    loadMissing: (taskId, provider, number) => {
      const key = reviewKey(taskId, provider, number);
      if (!loaded.viewed.has(key)) void get().loadViewed(taskId, provider, number);
      if (!loaded.summaries.has(key)) void loadSummary(taskId, provider, number);
    },

    setViewed: (taskId, provider, number, path, blob) => {
      const key = reviewKey(taskId, provider, number);
      const marks = { ...get().viewed[key] };
      if (blob === null) delete marks[path];
      else marks[path] = blob;
      marksMade.set(key, (marksMade.get(key) ?? 0) + 1);
      set({ viewed: { ...get().viewed, [key]: marks } });
      void ipc()
        .prReviewSetViewed({ taskId, provider, number, path, blob })
        .catch(() => undefined);
    },

    setResolved: async (projectId, cwd, review, threadId, resolved) => {
      const key = { projectId, cwd, number: review.number };
      flip(key, threadId, resolved);
      let error: PrWriteError | null = null;
      try {
        const resp = await ipc().prReviewSetResolved({
          projectId,
          cwd,
          number: review.number,
          threadId,
          resolved,
        });
        if (!resp.success) error = ipcError(resp.error ?? 'unknown error');
      } catch (err) {
        error = ipcError(String(err));
      }
      // Shown again once confirmed (a poll that began before the PR had it
      // brought the old state back), or undone if refused.
      flip(key, threadId, error ? !resolved : resolved);
      return error ? { ok: false, error } : { ok: true };
    },

    react: async (projectId, cwd, review, commentId, content, on) => {
      const key = { projectId, cwd, number: review.number };
      const flipTo = (to: boolean) =>
        mapComment(key, commentId, (c) => ({
          ...c,
          reactions: toggleReaction(c.reactions, content, to),
        }));
      flipTo(on);
      let error: PrWriteError | null = null;
      try {
        const resp = await ipc().prReviewReact({
          projectId,
          cwd,
          number: review.number,
          commentId,
          content,
          on,
        });
        if (!resp.success) error = ipcError(resp.error ?? 'unknown error');
      } catch (err) {
        error = ipcError(String(err));
      }
      // As a resolve: shown again once confirmed, or undone.
      flipTo(error ? !on : on);
      return error ? { ok: false, error } : { ok: true };
    },

    postReply: async ({ projectId, cwd, taskId, review }, draft, resolve) => {
      const threadId = draft.replyTo;
      if (!threadId) return { ok: false, error: ipcError('not a reply') };
      if (get().posting[draft.id]) return { ok: true };
      setPosting(draft.id, true);
      try {
        const resp = await ipc().prReviewReply({
          projectId,
          cwd,
          taskId,
          number: review.number,
          threadId,
          body: draft.text,
          draftId: draft.id,
        });
        if (!resp.success || !resp.data)
          return { ok: false, error: ipcError(resp.error ?? 'unknown error') };
        appendComment({ projectId, cwd, number: review.number }, threadId, resp.data);
        if (!resolve) return { ok: true };
        const resolved = await get().setResolved(projectId, cwd, review, threadId, true);
        return resolved.ok ? resolved : { ...resolved, posted: 1 };
      } catch (err) {
        return { ok: false, error: ipcError(String(err)) };
      } finally {
        setPosting(draft.id, false);
      }
    },

    replyGeneral: async (projectId, cwd, review, to, text) => {
      if (get().posting[to.id]) return { ok: true };
      const key = { projectId, cwd, number: review.number };
      const pending: PrReviewComment = {
        id: `pending:${crypto.randomUUID()}`,
        author: 'You',
        authorUrl: null,
        body: generalReplyBody(review.capabilities.generalReply, to, text),
        createdAt: new Date().toISOString(),
        url: '',
        reactions: [],
      };
      mapConversation(key, (list) => [...list, pending]);
      setPosting(to.id, true);
      let error: PrWriteError | null = null;
      try {
        const resp = await ipc().prReviewReplyGeneral({
          projectId,
          cwd,
          number: review.number,
          to: { id: to.id, author: to.author, body: to.body },
          body: text,
        });
        if (resp.success && resp.data) {
          const posted = resp.data;
          // In the pending one's place, or at the end if a poll since dropped it.
          mapConversation(key, (list) => putComment(list, posted, pending.id));
        } else error = ipcError(resp.error ?? 'unknown error');
      } catch (err) {
        error = ipcError(String(err));
      } finally {
        setPosting(to.id, false);
      }
      if (!error) return { ok: true };
      mapConversation(key, (list) => list.filter((c) => c.id !== pending.id));
      return { ok: false, error };
    },

    submit: async (projectId, cwd, taskId, review, verdict, body) => {
      try {
        const resp = await ipc().prReviewSubmit({
          projectId,
          cwd,
          taskId,
          number: review.number,
          verdict,
          body,
        });
        if (!resp.success || !resp.data)
          return { ok: false, error: ipcError(resp.error ?? 'unknown error') };
        const { postedDraftIds, error, heldBackDraftIds = [] } = resp.data;
        // Main clears the summary once the submit got through (drafts written
        // on an older head are held back, as drafts).
        if (!error) {
          const key = reviewKey(taskId, review.provider, review.number);
          clearTimeout(pendingSaves.get(key));
          pendingSaves.delete(key);
          unsaved.delete(key);
          putSummary(key, null);
          summaryBase.set(key, '');
        }
        if (postedDraftIds.length > 0 || !error) {
          await reloadPrReview({ projectId, cwd, number: review.number });
        }
        if (error) return { ok: false, error, posted: postedDraftIds.length };
        return heldBackDraftIds.length > 0
          ? { ok: true, heldBack: heldBackDraftIds.length, posted: postedDraftIds.length }
          : { ok: true };
      } catch (err) {
        return { ok: false, error: ipcError(String(err)) };
      }
    },
  };
});

/**
 * An agent's summary arrives behind the editor's back: main says the task's
 * review drafts changed, and each loaded summary of that task is refetched.
 * Runs until the returned stop (the review boot module).
 */
export function installSummarySync(): () => void {
  return bus.on('diffComments:changed', ({ taskId }) => {
    void useReviewSession.getState().refreshSummaries(taskId);
  });
}
