import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { PrProvider, PrReview } from '@shared/pr';
import { FORGE_CAPABILITIES } from '@shared/forgeCapabilities';
// Transforms the graph at collection, which no test's timeout bounds.
import '../reviewSession';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), offer: vi.fn() },
}));

const review = (n: number, provider: PrProvider = 'github'): PrReview => ({
  provider,
  capabilities: FORGE_CAPABILITIES[provider],
  number: n,
  title: 't',
  body: '',
  url: 'u',
  viewerIsAuthor: false,
  viewerIsRequestedReviewer: false,
  viewerIsAssignee: false,
  viewerCommented: false,
  verdicts: ['comment'],
  base: 'b',
  head: 'h',
  threads: [],
  conversation: [],
  author: 'a',
  authorUrl: null,
  createdAt: '',
  lastActivityAt: '',
  state: 'open',
  baseRef: 'main',
  headRef: 'feat',
  commits: 1,
  behindBase: 0,
  reviewers: [],
  assignees: [],
  issues: [],
  viewerReview: null,
  checks: [],
  checksIncomplete: false,
  files: [],
});

/** The session store, and the PR cache its writes show in (project `p1`, checkout `/wt`). */
async function freshStore() {
  vi.resetModules();
  const session = await import('../reviewSession');
  const { prReviews, reloadPrReview } = await import('../prStore');
  const at = (number: number) => ({ projectId: 'p1', cwd: '/wt', number });
  return {
    ...session,
    usePrReviews: session.useReviewSession,
    load: (number: number) => reloadPrReview(at(number)),
    held: (number: number) => prReviews.get(at(number)).data,
  };
}

describe('reviewSession writes', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  const withThread = (): PrReview => ({
    ...review(4),
    threads: [
      {
        id: 'T1',
        path: 'a.ts',
        line: 3,
        startLine: null,
        side: 'RIGHT',
        isOutdated: false,
        resolved: false,
        comments: [],
      },
    ],
  });

  it('resolves a thread at once, and undoes it when the PR refuses', async () => {
    api['prReview:load'] = vi.fn(() => Promise.resolve({ success: true, data: withThread() }));
    const { usePrReviews, load, held } = await freshStore();
    await load(4);
    const resolved = () => held(4)!.threads[0]!.resolved;

    let answer: (v: unknown) => void = () => {};
    api['prReview:setResolved'] = vi.fn(() => new Promise((r) => (answer = r)));
    const pending = usePrReviews.getState().setResolved('p1', '/wt', review(4), 'T1', true);
    expect(resolved()).toBe(true);
    answer({ success: false, error: 'Resource not accessible' });
    expect(await pending).toEqual({
      ok: false,
      error: { kind: 'other', message: 'Resource not accessible' },
    });
    expect(resolved()).toBe(false);
  });

  const posted = { id: 'C9', author: 'me', body: 'Done', createdAt: '', url: '' };
  const poster = { projectId: 'p1', cwd: '/wt', taskId: 't1', review: review(4) };

  it('posts a draft reply, adds it to its thread, and resolves the thread when asked', async () => {
    api['prReview:load'] = vi.fn(() => Promise.resolve({ success: true, data: withThread() }));
    api['prReview:reply'] = vi.fn(() => Promise.resolve({ success: true, data: posted }));
    const { usePrReviews, load, held } = await freshStore();
    await load(4);
    const pending = usePrReviews
      .getState()
      .postReply(poster, { id: 'd1', replyTo: 'T1', text: 'Done' }, true);
    expect(usePrReviews.getState().posting).toEqual({ d1: true });
    expect(await pending).toEqual({ ok: true });
    expect(api['prReview:reply']).toHaveBeenCalledWith({
      projectId: 'p1',
      cwd: '/wt',
      taskId: 't1',
      number: 4,
      threadId: 'T1',
      body: 'Done',
      draftId: 'd1',
    });
    const thread = held(4)!.threads[0]!;
    expect(thread.comments).toEqual([posted]);
    expect(thread.resolved).toBe(true);
    expect(usePrReviews.getState().posting).toEqual({});
  });

  it('keeps the thread as it was when the PR refuses the reply', async () => {
    api['prReview:load'] = vi.fn(() => Promise.resolve({ success: true, data: withThread() }));
    api['prReview:reply'] = vi.fn(() => Promise.resolve({ success: false, error: 'Not Found' }));
    const { usePrReviews, load, held } = await freshStore();
    await load(4);
    expect(
      await usePrReviews.getState().postReply(poster, { id: 'd1', replyTo: 'T1', text: 'x' }, true),
    ).toEqual({ ok: false, error: { kind: 'other', message: 'Not Found' } });
    expect(api['prReview:setResolved']).not.toHaveBeenCalled();
    expect(held(4)!.threads[0]!.comments).toEqual([]);
  });

  it('says the reply went when only the resolve failed', async () => {
    api['prReview:load'] = vi.fn(() => Promise.resolve({ success: true, data: withThread() }));
    api['prReview:reply'] = vi.fn(() => Promise.resolve({ success: true, data: posted }));
    api['prReview:setResolved'] = vi.fn(() => Promise.resolve({ success: false, error: 'nope' }));
    const { usePrReviews, load } = await freshStore();
    await load(4);
    expect(
      await usePrReviews.getState().postReply(poster, { id: 'd1', replyTo: 'T1', text: 'x' }, true),
    ).toEqual({ ok: false, error: { kind: 'other', message: 'nope' }, posted: 1 });
  });

  const said = {
    id: 'IC1',
    author: 'ada',
    authorUrl: null,
    body: 'Split this?',
    createdAt: '',
    url: '',
    reactions: [],
    byViewer: false,
    byBot: false,
  };
  const withConversation = (): PrReview => ({ ...review(4), conversation: [said] });

  it('shows a general reply at once as it will post, then swaps in the posted one', async () => {
    api['prReview:load'] = vi.fn(() =>
      Promise.resolve({ success: true, data: withConversation() }),
    );
    let answer: (v: unknown) => void = () => {};
    api['prReview:replyGeneral'] = vi.fn(() => new Promise((r) => (answer = r)));
    const { usePrReviews, load, held } = await freshStore();
    await load(4);
    const conversation = () => held(4)!.conversation;

    const pending = usePrReviews.getState().replyGeneral('p1', '/wt', review(4), said, 'Yes');
    expect(conversation()[1]).toMatchObject({ author: 'You', body: '> Split this?\n\n@ada Yes' });
    expect(usePrReviews.getState().posting).toEqual({ IC1: true });
    expect(api['prReview:replyGeneral']).toHaveBeenCalledWith({
      projectId: 'p1',
      cwd: '/wt',
      number: 4,
      to: { id: 'IC1', author: 'ada', body: 'Split this?' },
      body: 'Yes',
    });
    answer({ success: true, data: posted });
    expect(await pending).toEqual({ ok: true });
    expect(conversation()).toEqual([said, posted]);
    expect(usePrReviews.getState().posting).toEqual({});
  });

  it('takes a general reply back out when the PR refuses it', async () => {
    api['prReview:load'] = vi.fn(() =>
      Promise.resolve({ success: true, data: withConversation() }),
    );
    api['prReview:replyGeneral'] = vi.fn(() =>
      Promise.resolve({ success: false, error: 'Forbidden' }),
    );
    const { usePrReviews, load, held } = await freshStore();
    await load(4);
    expect(await usePrReviews.getState().replyGeneral('p1', '/wt', review(4), said, 'Yes')).toEqual(
      { ok: false, error: { kind: 'other', message: 'Forbidden' } },
    );
    expect(held(4)!.conversation).toEqual([said]);
    expect(usePrReviews.getState().posting).toEqual({});
  });

  /** A bridge call held until the test answers it. */
  function deferred<T = unknown>() {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  }

  it('a poll that began before the PR confirmed a resolve does not flip it back', async () => {
    const poll = deferred();
    api['prReview:load'] = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: withThread() })
      .mockImplementationOnce(() => poll.promise);
    const write = deferred();
    api['prReview:setResolved'] = vi.fn(() => write.promise);
    const { usePrReviews, load, held } = await freshStore();
    await load(4);
    const pending = usePrReviews.getState().setResolved('p1', '/wt', review(4), 'T1', true);
    // The poll starts after the edit, and the forge answers it before the write lands.
    const polled = load(4);
    poll.resolve({ success: true, data: withThread() });
    await polled;
    write.resolve({ success: true });
    expect(await pending).toEqual({ ok: true });
    expect(held(4)!.threads[0]!.resolved).toBe(true);
  });

  it('a poll that began before the PR confirmed a general reply does not lose it', async () => {
    const poll = deferred();
    api['prReview:load'] = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: withConversation() })
      .mockImplementationOnce(() => poll.promise)
      .mockResolvedValue({
        success: true,
        data: { ...withConversation(), conversation: [said, posted] },
      });
    const write = deferred();
    api['prReview:replyGeneral'] = vi.fn(() => write.promise);
    const { usePrReviews, load, held } = await freshStore();
    await load(4);
    const pending = usePrReviews.getState().replyGeneral('p1', '/wt', review(4), said, 'Yes');
    const polled = load(4);
    poll.resolve({ success: true, data: withConversation() });
    await polled;
    expect(held(4)!.conversation).toEqual([said]);
    write.resolve({ success: true, data: posted });
    expect(await pending).toEqual({ ok: true });
    expect(held(4)!.conversation).toEqual([said, posted]);
    // A poll that already has it: once, not twice.
    await load(4);
    expect(held(4)!.conversation).toEqual([said, posted]);
  });

  it('refetches the review after a submit that posted', async () => {
    api['prReview:submit'] = vi.fn(() =>
      Promise.resolve({ success: true, data: { postedDraftIds: ['d1'] } }),
    );
    api['prReview:load'] = vi.fn(() => Promise.resolve({ success: true, data: review(4) }));
    const { usePrReviews } = await freshStore();
    expect(
      await usePrReviews.getState().submit('p1', '/wt', 't1', review(4), 'approve', 'LGTM'),
    ).toEqual({
      ok: true,
    });
    expect(api['prReview:submit']).toHaveBeenCalledWith({
      projectId: 'p1',
      cwd: '/wt',
      taskId: 't1',
      number: 4,
      verdict: 'approve',
      body: 'LGTM',
    });
    expect(api['prReview:load']).toHaveBeenCalledTimes(1);
  });

  it("returns the provider's refusal and does not refetch when nothing posted", async () => {
    api['prReview:submit'] = vi.fn(() =>
      Promise.resolve({
        success: true,
        data: { postedDraftIds: [], error: { kind: 'scope', fix: 'gh auth refresh -s repo' } },
      }),
    );
    const { usePrReviews } = await freshStore();
    expect(
      await usePrReviews.getState().submit('p1', '/wt', 't1', review(4), 'comment', 'x'),
    ).toEqual({
      ok: false,
      error: { kind: 'scope', fix: 'gh auth refresh -s repo' },
      posted: 0,
    });
    expect(api['prReview:load']).not.toHaveBeenCalled();
  });

  it('marks files viewed at once, saved behind, per task and PR', async () => {
    api['prReview:viewed'] = vi.fn(() =>
      Promise.resolve({ success: true, data: { 'a.ts': 'b1' } }),
    );
    const { usePrReviews, reviewKey } = await freshStore();
    const key = reviewKey('t1', 'github', 4);
    await usePrReviews.getState().loadViewed('t1', 'github', 4);
    expect(usePrReviews.getState().viewed[key]).toEqual({ 'a.ts': 'b1' });
    usePrReviews.getState().setViewed('t1', 'github', 4, 'b.ts', 'b2');
    usePrReviews.getState().setViewed('t1', 'github', 4, 'a.ts', null);
    expect(usePrReviews.getState().viewed[key]).toEqual({ 'b.ts': 'b2' });
    expect(api['prReview:setViewed']).toHaveBeenLastCalledWith({
      taskId: 't1',
      provider: 'github',
      number: 4,
      path: 'a.ts',
      blob: null,
    });
  });
});

describe('reviewSession viewed marks and a read in flight', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('a mark made while the marks are read is not taken back by the reply', async () => {
    // Main's marks, each call answered in the order it was made.
    const marks: Record<string, string> = { 'a.ts': 'b1' };
    const calls: Array<() => void> = [];
    api['prReview:viewed'] = vi.fn(
      () => new Promise((r) => calls.push(() => r({ success: true, data: { ...marks } }))),
    ) as never;
    api['prReview:setViewed'] = vi.fn(
      ({ path, blob }: { path: string; blob: string | null }) =>
        new Promise((r) =>
          calls.push(() => {
            if (blob === null) delete marks[path];
            else marks[path] = blob;
            r({ success: true });
          }),
        ),
    ) as never;
    const { usePrReviews, reviewKey } = await freshStore();
    const key = reviewKey('t1', 'github', 4);
    const loading = usePrReviews.getState().loadViewed('t1', 'github', 4);
    usePrReviews.getState().setViewed('t1', 'github', 4, 'b.ts', 'b2');
    // The read was asked first: it is answered without the mark.
    calls.shift()!();
    await Promise.resolve();
    expect(usePrReviews.getState().viewed[key]).toEqual({ 'b.ts': 'b2' });
    while (calls.length > 0) {
      calls.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    }
    await loading;
    expect(usePrReviews.getState().viewed[key]).toEqual({ 'a.ts': 'b1', 'b.ts': 'b2' });
  });

  it('asks for the marks again only once main has answered the mark the reply may lack', async () => {
    const replies: Array<() => void> = [];
    api['prReview:viewed'] = vi.fn(
      () => new Promise((r) => replies.push(() => r({ success: true, data: { 'b.ts': 'b2' } }))),
    ) as never;
    let answerMark!: () => void;
    api['prReview:setViewed'] = vi.fn(
      () => new Promise((r) => (answerMark = () => r({ success: true }))),
    ) as never;
    const { usePrReviews, reviewKey } = await freshStore();
    const loading = usePrReviews.getState().loadViewed('t1', 'github', 4);
    usePrReviews.getState().setViewed('t1', 'github', 4, 'b.ts', 'b2');
    replies.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    // The reply may lack the mark, and the mark is unanswered: no read yet.
    expect(api['prReview:viewed']).toHaveBeenCalledTimes(1);
    answerMark();
    await vi.waitFor(() => expect(api['prReview:viewed']).toHaveBeenCalledTimes(2));
    replies.shift()!();
    await loading;
    expect(usePrReviews.getState().viewed[reviewKey('t1', 'github', 4)]).toEqual({ 'b.ts': 'b2' });
  });

  it('a mark whose bridge throws at once leaves the next read to land', async () => {
    api['prReview:setViewed'] = vi.fn(() => {
      throw new Error('bridge gone');
    }) as never;
    api['prReview:viewed'] = vi.fn(() =>
      Promise.resolve({ success: true, data: { 'a.ts': 'b1' } }),
    );
    const { usePrReviews, reviewKey } = await freshStore();
    usePrReviews.getState().setViewed('t1', 'github', 4, 'b.ts', 'b2');
    await usePrReviews.getState().loadViewed('t1', 'github', 4);
    expect(usePrReviews.getState().viewed[reviewKey('t1', 'github', 4)]).toEqual({ 'a.ts': 'b1' });
  });
});

describe('reviewSession summaries', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    vi.useFakeTimers();
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => {
    vi.useRealTimers();
    resetWindow();
  });

  it("loads the agent's summary, saves the person's edit once they stop typing", async () => {
    api['prReview:getSummary'] = vi.fn(() =>
      Promise.resolve({ success: true, data: { body: 'From agent', author: 'agent' } }),
    );
    const { usePrReviews, reviewKey } = await freshStore();
    const key = reviewKey('t1', 'ado', 7);
    await usePrReviews.getState().loadReview('t1', 'ado', 7);
    expect(usePrReviews.getState().summaries[key]).toEqual({ body: 'From agent', author: 'agent' });
    usePrReviews.getState().setSummary('t1', 'ado', 7, 'Mi');
    usePrReviews.getState().setSummary('t1', 'ado', 7, 'Mine');
    expect(usePrReviews.getState().summaries[key]).toEqual({ body: 'Mine', author: 'user' });
    // A refetch mid-typing doesn't undo the edit.
    await usePrReviews.getState().refreshSummaries('t1');
    expect(api['prReview:getSummary']).toHaveBeenCalledTimes(2);
    expect(usePrReviews.getState().summaries[key]!.body).toBe('Mine');
    vi.advanceTimersByTime(500);
    expect(api['prReview:setSummary']).toHaveBeenCalledTimes(1);
    expect(api['prReview:setSummary']).toHaveBeenCalledWith({
      taskId: 't1',
      provider: 'ado',
      number: 7,
      body: 'Mine',
      // Built on what was loaded, which had no version: the save is refused if the agent wrote since.
      ifUnchangedSince: '',
    });
  });

  it("shows the agent's rewrite after a refused save, and offers the person's text back", async () => {
    vi.useFakeTimers();
    const theirs = { body: 'Agent rewrote it', author: 'agent', updatedAt: 'v2' };
    api['prReview:getSummary'] = vi.fn(() => Promise.resolve({ success: true, data: theirs }));
    api['prReview:setSummary'] = vi.fn(() =>
      Promise.resolve({ success: false, code: 'CONFLICT', error: 'changed', data: theirs }),
    );
    const { usePrReviews, reviewKey } = await freshStore();
    const { toast } = await import('@renderer/platform');
    const key = reviewKey('t1', 'ado', 7);
    usePrReviews.getState().setSummary('t1', 'ado', 7, 'Mine');
    vi.advanceTimersByTime(500);
    await vi.waitFor(() => expect(toast.offer).toHaveBeenCalledTimes(1));
    // An agent write elsewhere on the task refetches summaries meanwhile.
    await usePrReviews.getState().refreshSummaries('t1');
    expect(usePrReviews.getState().summaries[key]!.body).toBe('Agent rewrote it');
    // "Use mine" saves the person's text over the version shown: another
    // agent write since would offer again.
    const [, offer] = vi.mocked(toast.offer).mock.calls[0]!;
    offer.action.onClick();
    expect(usePrReviews.getState().summaries[key]!.body).toBe('Mine');
    await vi.waitFor(() =>
      expect(api['prReview:setSummary']).toHaveBeenLastCalledWith({
        taskId: 't1',
        provider: 'ado',
        number: 7,
        body: 'Mine',
        ifUnchangedSince: 'v2',
      }),
    );
  });

  it("waits for the person's save in flight, and builds the next on the version it got", async () => {
    let finish: (v: unknown) => void = () => {};
    api['prReview:setSummary'] = vi
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
      .mockResolvedValue({
        success: true,
        data: { body: 'Mine, more', author: 'user', updatedAt: 'v2' },
      });
    const { usePrReviews } = await freshStore();
    usePrReviews.getState().setSummary('t1', 'ado', 7, 'Mine');
    vi.advanceTimersByTime(500);
    usePrReviews.getState().setSummary('t1', 'ado', 7, 'Mine, more');
    vi.advanceTimersByTime(500);
    // The second save waits for the first, rather than racing it on the old version.
    expect(api['prReview:setSummary']).toHaveBeenCalledTimes(1);
    finish({ success: true, data: { body: 'Mine', author: 'user', updatedAt: 'v1' } });
    await vi.waitFor(() => expect(api['prReview:setSummary']).toHaveBeenCalledTimes(2));
    expect(api['prReview:setSummary']).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: 'Mine, more', ifUnchangedSince: 'v1' }),
    );
  });
});

describe('reviewSession: per project, and what arrives from main', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it("the composer's kind is remembered per project PR, not per PR number", async () => {
    const { usePrReviews, kindPickKey } = await freshStore();
    const pr = { provider: 'github' as const, number: 4 };
    usePrReviews.getState().pickKind('pX', pr, 'note');
    expect(usePrReviews.getState().kindPicks[kindPickKey('pX', pr)]).toBe('note');
    expect(usePrReviews.getState().kindPicks[kindPickKey('pY', pr)]).toBeUndefined();
  });

  it('a write to a PR that is not loaded still reaches the PR, and shows nowhere', async () => {
    const { usePrReviews, held } = await freshStore();
    expect(await usePrReviews.getState().setResolved('p1', '/wt', review(4), 'T1', true)).toEqual({
      ok: true,
    });
    expect(api['prReview:setResolved']).toHaveBeenCalledTimes(1);
    expect(held(4)).toBeUndefined();
  });

  it("installSummarySync refetches a task's loaded summaries when main says its drafts changed, until stopped", async () => {
    const { usePrReviews, installSummarySync } = await freshStore();
    const { bus } = await import('@renderer/platform');
    // Importing the store subscribed to nothing.
    expect(api.on).not.toHaveBeenCalled();
    await usePrReviews.getState().loadReview('t1', 'github', 4);
    const stop = installSummarySync();
    vi.mocked(api['prReview:getSummary']).mockClear();
    bus.emit('diffComments:changed', { taskId: 't1' });
    bus.emit('diffComments:changed', { taskId: 'other' });
    expect(api['prReview:getSummary']).toHaveBeenCalledTimes(1);
    stop();
    bus.emit('diffComments:changed', { taskId: 't1' });
    expect(api['prReview:getSummary']).toHaveBeenCalledTimes(1);
  });
});
