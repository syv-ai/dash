import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import type { ActivityInfo } from '@shared/activity';
import type { StoredTask } from '@shared/types';
import { ControlError, createRegistry, type Registry } from '../../registry';
import {
  fakeLookups,
  fakeMessageAddress,
  liveIn,
  fakeMessageLog,
  fakeNoticeBoard,
  makeProject,
  makeTask,
} from '../../__tests__/fixtures';
import type { LiveSession } from '@main/services/claude';
import type { InboxWriteError, Restarted, TaskInbox } from '@main/services/session';
import { createReplyReader, registerTaskCapabilities, type TaskCapabilityDeps } from '../tasks';

const orch = { kind: 'orchestrator' } as const;
const asTask = (taskId: string) => ({ kind: 'task', taskId }) as const;
const SOCK = '/tmp/cc-socks/7.sock';
const TRANSCRIPT = '/cfg/projects/x/sess-1.jsonl';

// The inboxes sessions reported, by task and socket (taskInbox.ts keeps the real ones).
let inboxes: Map<string, Map<string, TaskInbox>>;
const setTaskInbox = (taskId: string, inbox: TaskInbox) => {
  const byTask = inboxes.get(taskId) ?? new Map<string, TaskInbox>();
  inboxes.set(taskId, byTask.set(inbox.socket, inbox));
};
const getTaskInbox = (taskId: string, socket: string) => inboxes.get(taskId)?.get(socket);
const dropTaskInbox = (taskId: string, socket?: string) =>
  void (socket === undefined ? inboxes.delete(taskId) : inboxes.get(taskId)?.delete(socket));
/** A failed inbox write, as postToInbox rejects with. */
const writeError = (message: string, delivered: InboxWriteError['delivered']) =>
  Object.assign(new Error(message), { delivered });

let tasks: StoredTask[];
let activity: Record<string, ActivityInfo>;
/** The tasks whose own turn runs, also while they wait. */
let turns: Set<string>;
let untrusted: Record<string, string>;
let sessions: Map<string, LiveSession>;
let transcripts: Record<string, string>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let deps: Record<keyof TaskCapabilityDeps, Mock<(...args: any[]) => any>>;
let registry: Registry;

const live = (status = 'idle'): LiveSession => ({
  pid: 7,
  sessionId: 'sess-1',
  name: 't',
  messagingSocketPath: SOCK,
  startedAt: null,
  status,
});
const inbox = (socket = SOCK): TaskInbox => ({ socket, token: 'tok', transcriptPath: TRANSCRIPT });
const task = (id: string) => tasks.find((t) => t.id === id)!;
/** The child task with a running session whose inbox Dash knows. */
function running(state: ActivityInfo['state'] = 'idle'): void {
  task('child').jobId = 'job-c';
  sessions.set('job-c', live());
  setTaskInbox('child', inbox());
  activity = { child: { state } };
}

beforeEach(() => {
  const projects = [makeProject({ id: 'pA' })];
  tasks = [
    makeTask({ id: 'me', projectId: 'pA', dashAccess: true, name: 'Me' }),
    makeTask({ id: 'child', projectId: 'pA', parentTaskId: 'me', name: 'Child' }),
    makeTask({ id: 'old', projectId: 'pA', archivedAt: '2026-01-03T00:00:00.000Z' }),
  ];
  activity = {};
  turns = new Set();
  untrusted = {};
  sessions = new Map();
  transcripts = {};
  inboxes = new Map();
  deps = {
    getListedProjects: vi.fn(() => projects),
    getProject: vi.fn((id: string) => projects.find((p) => p.id === id)),
    getTask: vi.fn((id: string) => tasks.find((t) => t.id === id)),
    getTasks: vi.fn((projectId: string) => tasks.filter((t) => t.projectId === projectId)),
    getActivity: vi.fn(() => activity),
    isTurnRunning: vi.fn((id: string) => turns.has(id)),
    getActivityTiming: vi.fn(() => ({})),
    getStatusLine: vi.fn(() => ({})),
    getUntrustedRoot: vi.fn((id: string) => untrusted[id]),
    getRemoteControl: vi.fn(() => ({ wanted: null, state: 'off', url: null })),
    getLiveSessions: vi.fn(() => liveIn(sessions)),
    messageAddress: vi.fn(fakeMessageAddress),
    messages: fakeMessageLog(),
    notices: fakeNoticeBoard(),
    onActivityChange: vi.fn(() => () => {}),
    onTasksChange: vi.fn(() => () => {}),
    recheckTrust: vi.fn(async (id: string) => !untrusted[id]),
    startSession: vi.fn(
      async (_id: string): Promise<Restarted> => ({ jobId: 'job-1', promptNotSent: null }),
    ),
    getInbox: vi.fn(getTaskInbox),
    dropInbox: vi.fn(dropTaskInbox),
    postToInbox: vi.fn(async () => {}),
    isUndelivered: (err: unknown) => (err as { delivered?: string }).delivered === 'no',
    transcriptPathFor: vi.fn(() => null),
    readTranscript: vi.fn(async (file: string) => transcripts[file] ?? null),
    showHeldNotice: vi.fn(),
  } as never;
  registry = createRegistry(fakeLookups(projects, tasks));
  registerTaskCapabilities(registry, deps as never);
});

afterEach(() => {
  vi.useRealTimers();
});

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 200;
  } catch (err) {
    if (err instanceof ControlError) return err.status;
    throw err;
  }
}

const send = (
  over: Record<string, unknown> = {},
  caller: typeof orch | ReturnType<typeof asTask> = orch,
) =>
  registry.call(caller, 'tasks.message', {
    taskId: 'child',
    text: 'What is 17 + 25?',
    ...over,
  }) as Promise<{
    messageId: string;
    queued: boolean;
    task: { id: string; state: string };
  }>;

describe('tasks.message', () => {
  it('writes the header and body once to the known inbox', async () => {
    running();
    const result = await send();
    expect(result.messageId).toMatch(/^m_[0-9a-f]{8}$/);
    expect(result).toMatchObject({ queued: false, task: { id: 'child', state: 'idle' } });
    expect(deps.postToInbox).toHaveBeenCalledTimes(1);
    const [to, text] = deps.postToInbox.mock.calls[0]!;
    expect(to).toEqual(inbox());
    expect(text).toBe(
      `[Message from an orchestrator via Dash · id ${result.messageId} · your last message of this turn is read as the reply]\n\nWhat is 17 + 25?`,
    );
    expect(deps.startSession).not.toHaveBeenCalled();
  });

  it('names the sending task, or the given --from, and says when no reply is needed', async () => {
    running();
    await send({}, asTask('me'));
    expect(deps.postToInbox.mock.calls[0]![1]).toContain('[Message from task "Me" (me) via Dash');
    await send({ from: 'Holi', noReply: true });
    expect(deps.postToInbox.mock.calls[1]![1]).toMatch(
      /^\[Message from Holi via Dash · id m_\w+ · no reply needed\]/,
    );
    expect(await status(send({ from: 'two\nlines' }))).toBe(400);
  });

  it('is queued when the task is working', async () => {
    running('busy');
    expect(await send()).toMatchObject({ queued: true, task: { state: 'working' } });
  });

  it("is queued when the task's turn runs beside a prompt it waits on, not when only a subagent's prompt is left", async () => {
    running('waiting');
    turns.add('child');
    expect(await send()).toMatchObject({ queued: true, task: { state: 'waiting' } });
    turns.clear();
    expect(await send()).toMatchObject({ queued: false, task: { state: 'waiting' } });
  });

  it('refuses an archived task, one that needs trust, and the caller itself', async () => {
    expect(await status(send({ taskId: 'old' }))).toBe(409);
    untrusted = { child: '/repo' };
    expect(await status(send())).toBe(409);
    expect(await status(send({ taskId: 'me' }, asTask('me')))).toBe(403);
    expect(deps.startSession).not.toHaveBeenCalled();
    expect(deps.postToInbox).not.toHaveBeenCalled();
  });

  it('refuses a running session with no inbox known, naming the fix', async () => {
    vi.useFakeTimers();
    running();
    dropTaskInbox('child');
    const pending = send();
    const settled = expect(pending).rejects.toMatchObject({
      status: 409,
      message:
        'no inbox known yet for Child: run `dashctl tasks restart child` (same conversation) and try again',
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await settled;
    expect(deps.postToInbox).not.toHaveBeenCalled();
  });

  it("sends to the live session's inbox, never another session's in the worktree", async () => {
    vi.useFakeTimers();
    running();
    dropTaskInbox('child');
    // A `claude -p` the agent ran in its worktree reported last: not used.
    setTaskInbox('child', inbox('/tmp/cc-socks/other.sock'));
    const settled = expect(send()).rejects.toMatchObject({ status: 409 });
    await vi.advanceTimersByTimeAsync(5_000);
    await settled;
    // The task's own session, then another `claude -p`: the live one is used.
    setTaskInbox('child', inbox());
    setTaskInbox('child', inbox('/tmp/cc-socks/third.sock'));
    await send();
    expect(deps.postToInbox.mock.calls.at(-1)![0]).toMatchObject({ socket: SOCK });
  });

  it('starts a stopped session, waits for its inbox, then sends', async () => {
    vi.useFakeTimers();
    deps.startSession.mockImplementation(async (id: string) => {
      task(id).jobId = 'job-new';
      return {
        jobId: 'job-new',
        promptNotSent: { why: 'unsure', message: 'Look.', text: 'Fix it.' },
      };
    });
    const pending = send();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(deps.startSession).toHaveBeenCalledWith('child');
    sessions.set('job-new', live());
    await vi.advanceTimersByTimeAsync(1_000);
    expect(deps.postToInbox).not.toHaveBeenCalled();
    setTaskInbox('child', inbox());
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(pending).resolves.toMatchObject({
      queued: false,
      promptNotSent: { why: 'unsure', text: 'Fix it.' },
    });
    expect(deps.postToInbox).toHaveBeenCalledTimes(1);
  });

  it('gives up after 30 s when the started session reports no inbox, sending nothing', async () => {
    vi.useFakeTimers();
    deps.startSession.mockImplementation(async (id: string) => {
      task(id).jobId = 'job-new';
      sessions.set('job-new', live());
      return { jobId: 'job-new', promptNotSent: null };
    });
    const settled = expect(send()).rejects.toMatchObject({ status: 504 });
    await vi.advanceTimersByTimeAsync(31_000);
    await settled;
    expect(deps.postToInbox).not.toHaveBeenCalled();
  });

  it('drops the inbox on a failed write and says whether it may have been delivered', async () => {
    running();
    deps.postToInbox.mockRejectedValueOnce(
      writeError('the session is no longer taking messages (its inbox socket is gone)', 'no'),
    );
    await expect(send()).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('nothing was sent'),
    });
    expect(getTaskInbox('child', SOCK)).toBeUndefined();
    running();
    deps.postToInbox.mockRejectedValueOnce(
      writeError("the session's inbox did not answer in time", 'unknown'),
    );
    await expect(send()).rejects.toMatchObject({
      message: expect.stringContaining("don't send it again"),
    });
    expect(deps.postToInbox).toHaveBeenCalledTimes(2);
  });
});

const peerLine = (messageId: string) =>
  JSON.stringify({
    type: 'user',
    isMeta: true,
    origin: { kind: 'peer' },
    message: {
      content: `Another Claude session sent a message:\n[Message from an orchestrator via Dash · id ${messageId} · your last message of this turn is read as the reply]\n\nQ`,
    },
  });
const answerLine = (text: string, id = `a-${text}`) =>
  JSON.stringify({ type: 'assistant', message: { id, content: [{ type: 'text', text }] } });

describe('tasks.reply', () => {
  const reply = (messageId: string) =>
    registry.call(orch, 'tasks.reply', { taskId: 'child', messageId });

  it('is 404 for an id Dash does not know', async () => {
    await expect(reply('m_00000000')).rejects.toMatchObject({
      status: 404,
      message: expect.stringContaining('kept in memory until Dash restarts'),
    });
  });

  it('is pending until the task answered and stopped working, then done', async () => {
    running('busy');
    const { messageId } = await send();
    expect(await reply(messageId)).toEqual({
      messageId,
      status: 'pending',
      queued: true,
      text: null,
    });

    transcripts[TRANSCRIPT] = [peerLine(messageId), answerLine('4')].join('\n');
    expect(await reply(messageId)).toMatchObject({ status: 'pending', text: '4' });

    transcripts[TRANSCRIPT] += '\n' + answerLine('42');
    activity = { child: { state: 'idle' } };
    expect(await reply(messageId)).toEqual({ messageId, status: 'done', queued: true, text: '42' });
  });

  it('falls back to the session transcript Dash locates when no hook named one', async () => {
    running();
    setTaskInbox('child', { ...inbox(), transcriptPath: null });
    const { messageId } = await send();
    deps.transcriptPathFor.mockReturnValue('/elsewhere.jsonl');
    transcripts['/elsewhere.jsonl'] = [peerLine(messageId), answerLine('42')].join('\n');
    expect(await reply(messageId)).toMatchObject({ status: 'done', text: '42' });
  });

  it('follows the conversation to another account, where the file the hook named is gone', async () => {
    running();
    const { messageId } = await send();
    deps.transcriptPathFor.mockReturnValue('/work/moved.jsonl');
    transcripts['/work/moved.jsonl'] = [peerLine(messageId), answerLine('42')].join('\n');
    expect(await reply(messageId)).toMatchObject({ status: 'done', text: '42' });
  });

  it('is read-only and open to tasks', async () => {
    running();
    const { messageId } = await send({}, asTask('me'));
    expect(
      await status(registry.call(asTask('me'), 'tasks.reply', { taskId: 'child', messageId })),
    ).toBe(200);
  });
});

describe('pendingReplies', () => {
  it('returns each done reply once, leaving out noReply messages', async () => {
    running('busy');
    const a = await send();
    const b = await send({ noReply: true });
    const replies = createReplyReader(deps as never);
    const reported = new Set<string>();
    transcripts[TRANSCRIPT] = [peerLine(a.messageId), answerLine('42')].join('\n');
    expect(await replies.pendingReplies('child', reported)).toEqual([]); // still working
    activity = { child: { state: 'idle' } };
    expect(await replies.pendingReplies('child', reported)).toEqual([
      { messageId: a.messageId, queued: true, text: '42' },
    ]);
    expect(await replies.pendingReplies('child', reported)).toEqual([]);
    expect(b.messageId).not.toBe(a.messageId);
    // Another watch keeps its own record, so it gets the reply too.
    expect(await replies.pendingReplies('child', new Set())).toHaveLength(1);
  });
});

describe('tasks.watch reply lines', () => {
  it('emits a reply once when a messaged task stops working, not for older messages', async () => {
    running('busy');
    const old = await send();
    const listeners: Array<() => void> = [];
    deps.onActivityChange.mockImplementation((l: () => void) => {
      listeners.push(l);
      return () => listeners.splice(listeners.indexOf(l), 1);
    });
    const lines: Array<Record<string, unknown>> = [];
    const ac = new AbortController();
    const done = registry.call(
      orch,
      'tasks.watch',
      { taskId: 'child' },
      { emit: (l) => lines.push(l as Record<string, unknown>), signal: ac.signal },
    );
    const sent = await send();
    transcripts[TRANSCRIPT] = [
      peerLine(old.messageId),
      answerLine('old'),
      peerLine(sent.messageId),
      answerLine('42'),
    ].join('\n');
    const replies = () => lines.filter((l) => l.event === 'reply');
    for (const l of [...listeners]) l();
    await new Promise((r) => setTimeout(r, 0));
    expect(replies()).toEqual([]); // still working
    activity = { child: { state: 'idle' } };
    for (const l of [...listeners]) l();
    await new Promise((r) => setTimeout(r, 0));
    for (const l of [...listeners]) l();
    await new Promise((r) => setTimeout(r, 0));
    expect(replies()).toEqual([
      { event: 'reply', taskId: 'child', messageId: sent.messageId, queued: true, text: '42' },
    ]);
    ac.abort();
    await done;
    expect(listeners).toHaveLength(0);
  });

  /** A watch of the child task, its activity listeners driven by the test. */
  function watchChild() {
    const listeners: Array<() => void> = [];
    deps.onActivityChange.mockImplementation((l: () => void) => {
      listeners.push(l);
      return () => listeners.splice(listeners.indexOf(l), 1);
    });
    const lines: Array<Record<string, unknown>> = [];
    const ac = new AbortController();
    const done = registry.call(
      orch,
      'tasks.watch',
      { taskId: 'child' },
      { emit: (l) => lines.push(l as Record<string, unknown>), signal: ac.signal },
    );
    const replies = () => lines.filter((l) => l.event === 'reply');
    const fire = () => {
      for (const l of [...listeners]) l();
    };
    return { replies, fire, ac, done };
  }

  it('emits one reply for a burst of activity events', async () => {
    running('busy');
    const w = watchChild();
    const sent = await send();
    transcripts[TRANSCRIPT] = [peerLine(sent.messageId), answerLine('42')].join('\n');
    activity = { child: { state: 'idle' } };
    w.fire();
    w.fire();
    w.fire();
    await vi.waitFor(() => expect(w.replies()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(w.replies()).toHaveLength(1);
    w.ac.abort();
    await w.done;
  });

  it("finds a reply on the poll when the transcript lands after the task's last event", async () => {
    vi.useFakeTimers();
    running('busy');
    const w = watchChild();
    const sent = await send();
    activity = { child: { state: 'idle' } };
    w.fire(); // idle, but the answer isn't written yet
    await vi.advanceTimersByTimeAsync(0);
    expect(w.replies()).toEqual([]);
    transcripts[TRANSCRIPT] = [peerLine(sent.messageId), answerLine('42')].join('\n');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(w.replies()).toEqual([
      { event: 'reply', taskId: 'child', messageId: sent.messageId, queued: true, text: '42' },
    ]);
    w.ac.abort();
    await w.done;
  });
});

describe('tasks.notify', () => {
  beforeEach(() => {
    task('child').dashAccess = true;
  });

  /** A watch by `caller` of every task it sees, its lines collected. */
  function watchAs(
    caller: typeof orch | ReturnType<typeof asTask>,
    input: Record<string, unknown> = {},
  ) {
    const lines: Array<Record<string, unknown>> = [];
    const ac = new AbortController();
    const done = registry.call(caller, 'tasks.watch', input, {
      emit: (l) => lines.push(l as Record<string, unknown>),
      signal: ac.signal,
    });
    const notices = () => lines.filter((l) => l.event === 'notice');
    const stop = async () => {
      ac.abort();
      await done;
    };
    return { notices, stop };
  }
  const notify = (to: string, text = 'PR #12 got a review') =>
    registry.call(asTask('child'), 'tasks.notify', { to, text }) as Promise<{
      delivered: boolean;
    }>;

  it('tells a task with Dash access how to reach the sender later, not one without', async () => {
    running();
    const { messageId } = await send();
    expect(deps.postToInbox.mock.calls[0]![1]).toContain(
      `to reach the sender later: dashctl tasks notify --to ${messageId}, the text on stdin]`,
    );
    task('child').dashAccess = false;
    await send();
    expect(deps.postToInbox.mock.calls[1]![1]).not.toContain('tasks notify');
  });

  it("reaches the sender's running watch as a notice line", async () => {
    running();
    const { messageId } = await send();
    const w = watchAs(orch);
    expect(await notify(messageId)).toEqual({ delivered: true });
    expect(w.notices()).toEqual([
      {
        event: 'notice',
        taskId: 'child',
        inReplyTo: messageId,
        text: 'PR #12 got a review',
        sentAt: expect.any(Number),
      },
    ]);
    expect(deps.showHeldNotice).not.toHaveBeenCalled();
    await w.stop();
  });

  it("goes to the task that sent the message, not to the orchestrator's watch", async () => {
    running();
    const { messageId } = await send({}, asTask('me'));
    const theirs = watchAs(orch);
    const mine = watchAs(asTask('me'));
    expect(await notify(messageId)).toEqual({ delivered: true });
    expect(mine.notices()).toHaveLength(1);
    expect(theirs.notices()).toEqual([]);
    await theirs.stop();
    await mine.stop();
  });

  it("is held when the sender isn't watching, shown to the person, and given to its next watch", async () => {
    running();
    const { messageId } = await send();
    expect(await notify(messageId)).toEqual({ delivered: false });
    expect(deps.showHeldNotice).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'child' }),
      expect.objectContaining({ inReplyTo: messageId, text: 'PR #12 got a review' }),
    );
    const w = watchAs(orch);
    expect(w.notices()).toHaveLength(1);
    await w.stop();
    const again = watchAs(orch);
    expect(again.notices()).toEqual([]);
    await again.stop();
  });

  it("reaches every orchestrator's watch, which tells its own by inReplyTo", async () => {
    running();
    const { messageId } = await send();
    const a = watchAs(orch);
    const b = watchAs(orch);
    expect(await notify(messageId)).toEqual({ delivered: true });
    for (const w of [a, b]) {
      expect(w.notices()).toEqual([expect.objectContaining({ inReplyTo: messageId })]);
    }
    await a.stop();
    await b.stop();
  });

  it("stays held while the sender's only watch doesn't see the task", async () => {
    running();
    const { messageId } = await send();
    const other = watchAs(orch, { taskId: 'me' });
    expect(await notify(messageId)).toEqual({ delivered: false });
    expect(other.notices()).toEqual([]);
    const all = watchAs(orch);
    expect(all.notices()).toEqual([expect.objectContaining({ inReplyTo: messageId })]);
    await other.stop();
    await all.stop();
  });

  it('refuses a message id the task was never sent, and callers other than tasks', async () => {
    running();
    expect(await status(notify('m_00000000'))).toBe(404);
    const { messageId } = await send();
    const from = (caller: typeof orch | ReturnType<typeof asTask>) =>
      status(registry.call(caller, 'tasks.notify', { to: messageId, text: 'x' }));
    expect(await from(orch)).toBe(403);
    expect(await from(asTask('me'))).toBe(404);
  });
});
