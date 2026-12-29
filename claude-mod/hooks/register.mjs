// The mod Dash loads into a session it shows as a conversation. It posts what
// Claude is writing, which subagents and scripts run and which commands the
// session has to Dash (`/mod/live`), and takes nothing back but how often to post. The turn
// never waits for it, and with Dash closed it posts nothing.
//
// `$` may only be written as `$.noun.call(...)`, so what other hooks need of it
// is kept as functions made in `session.start`, which comes before any turn.

/** Between two posts, where a window shows the conversation and where none does. */
const GAP_MS = 30;
const UNWATCHED_GAP_MS = 1000;
/** Subagents are read this often while any runs. */
const AGENTS_MS = 1000;
/** Readings without a running subagent before the reading stops: one that starts is listed late. */
const EMPTY_READINGS = 3;
const TEXT_LIMIT = 200_000;
/** Of a call's arguments only what names it shows before the call is recorded. */
const ARGUMENTS_LIMIT = 2_000;
const AGENTS_LIMIT = 50;
const SCRIPTS_LIMIT = 50;
const COMMAND_LIMIT = 2000;
/** Nothing says that the list changed: a server's prompts come once it has connected, which may also take commands away. */
const COMMANDS_MS = 3000;
const COMMANDS_LIMIT = 1000;
const DESCRIPTION_LIMIT = 300;
/** Recorded blocks kept until Dash has read them in the transcript file. */
const RECORDED_KEPT = 8;

/**
 * What Claude has written that the transcript file may not hold yet, in order.
 * `row` is the id of the transcript's line that has it, once there is one.
 */
let blocks = [];
let agents = [];
/** The scripts that run in the background, a subagent's too, by their task's id. No call lists them. */
const scripts = new Map();
/** What the person can run here; null until it was read. */
let commands = null;
/** Whether the Dash that runs now has them. */
let isTold = false;
/** How the `/` menu shows each command, by name, a server's prompts aside: the list itself doesn't say which are hidden. */
const shown = new Map();
let lastId = 0;
let isStreaming = false;
/** Goes up whenever the transcript file is about to have something new. */
let recorded = 0;

/** How much of each block's text Dash has, by the block's id. */
let had = new Map();
let isChanged = false;
let isPosting = false;
let deliver = null;
let pause = null;
let watchAgents = () => {};

function changed() {
  isChanged = true;
  if (isPosting || !deliver) return;
  isPosting = true;
  const done = () => {
    isPosting = false;
  };
  postChanges().then(done, done);
}

/** One post at a time, each with all that changed since the last: in order, and never more than Dash keeps up with. */
async function postChanges() {
  while (isChanged) {
    isChanged = false;
    const sending = blocks.map(({ id, kind, name, callId, row, text }) => {
      const from = had.get(id) ?? 0;
      return { id, kind, name, callId, row, from, text: text.slice(from) };
    });
    const telling = isTold ? null : commands;
    const answer = await deliver(
      JSON.stringify({
        blocks: sending,
        agents,
        scripts: [...scripts.values()].slice(0, SCRIPTS_LIMIT),
        recorded,
        ...(telling && { commands: telling }),
      }),
    );
    if (answer && telling && telling === commands) isTold = true;
    // A Dash that started since has none of it.
    had = new Map(answer?.isTaken ? sending.map((b) => [b.id, b.from + b.text.length]) : []);
    if (answer && !answer.isTaken) isChanged = true;
    await pause(answer?.isWatched ? GAP_MS : UNWATCHED_GAP_MS);
  }
}

/** The block being written at `index` of the response. */
function writing(index, kind, call = {}) {
  const open = blocks.find((b) => !b.row && b.index === index && b.kind === kind);
  if (open) return open;
  const block = {
    id: ++lastId,
    index,
    kind,
    name: null,
    callId: null,
    row: null,
    text: '',
    ...call,
  };
  blocks.push(block);
  changed();
  return block;
}

function write(block, text, limit) {
  if (block.text.length >= limit) return;
  block.text = (block.text + text).slice(0, limit);
  changed();
}

function begin() {
  isStreaming = true;
  blocks = blocks.filter((b) => b.row).slice(-RECORDED_KEPT);
  // The prompt, or the results of the calls before.
  noteRecorded();
}

function take(chunk) {
  if (!isStreaming) return;
  if (chunk.kind === 'text') write(writing(chunk.index, 'text'), chunk.text, TEXT_LIMIT);
  if (chunk.kind === 'thinking') writing(chunk.index, 'thinking');
  if (chunk.kind === 'tool') {
    writing(chunk.index, 'tool', { name: chunk.name, callId: chunk.id });
  }
  if (chunk.kind === 'input') write(writing(chunk.index, 'tool'), chunk.json, ARGUMENTS_LIMIT);
}

function end({ stopReason }) {
  isStreaming = false;
  // Null is a response cut short, whose words the interrupt's note is about to claim.
  if (stopReason !== null) dropUnrecorded();
}

function dropUnrecorded() {
  blocks = blocks.filter((b) => b.row);
  changed();
}

function noteRecorded() {
  recorded += 1;
  changed();
}

/** The transcript took a line: the block it holds is Dash's to read there. */
function noteRow({ door, uuid, message }) {
  if (door === 'response') {
    const [content] = message.content;
    const isIt = {
      text: (b) => b.kind === 'text',
      tool_use: (b) => b.callId === content?.id,
      thinking: (b) => b.kind === 'thinking',
    }[content?.type];
    const block = isIt && blocks.find((b) => !b.row && isIt(b));
    if (block) block.row = uuid;
  } else if (message.name === 'api_error') {
    // The request is made again, from its beginning.
    return dropUnrecorded();
  } else if (!isStreaming && door === 'note') {
    // What an interrupt cut short is recorded just before the note of it, under an id no hook hears.
    for (const block of blocks) block.row ??= uuid;
  }
  // The transcript shows no thinking.
  blocks = blocks.filter((b) => !(b.row && b.kind === 'thinking'));
  noteRecorded();
}

/**
 * Every hook does Dash's own work through here. One that throws is dropped by
 * Claude Code for the rest of the response, with a line about it, so a shape
 * not known here costs only the live view: Dash reads whole lines from the file.
 */
function heed(work, ...given) {
  try {
    work(...given);
  } catch {
    isStreaming = false;
    blocks = [];
    noteRecorded();
  }
}

/** As `heed`, for the scripts: one not known here costs a line of theirs. */
function heedScripts(work, ...given) {
  try {
    if (work(...given)) changed();
  } catch {
    // The next turn's end lists them all.
  }
}

const scriptOf = ({ id, description, command }, startedAt) => ({
  id,
  description: (description ?? '').slice(0, DESCRIPTION_LIMIT),
  command: (command ?? '').slice(0, COMMAND_LIMIT),
  startedAt,
});

/** A call that left a script running, or stopped one. */
function noteCall({ tool, description, command }, { result }, startedAt) {
  if (tool === 'TaskStop') return scripts.delete(result?.task_id);
  const id = tool === 'Monitor' ? result?.taskId : result?.backgroundTaskId;
  if (!id) return false;
  scripts.set(id, scriptOf({ id, description, command }, startedAt));
  return true;
}

/** The word on a task that Claude Code queues for Claude. One with no status is of a task that goes on. */
function noteQueued({ message }) {
  const [text = ''] = message.content.map((block) => block.text);
  if (!text.startsWith('<task-notification>')) return false;
  // What follows is the task's own words, which may hold anything.
  const [head] = text.split('<summary>');
  if (!head.includes('<status>')) return false;
  const ended = [...head.matchAll(/<task-id>([^<]*)<\/task-id>/g)].map(([, id]) => id);
  return ended.filter((id) => scripts.delete(id)).length > 0;
}

/** All that runs as a turn ends, which sets right what was missed: a mod loaded again has forgotten them. */
function noteAll({ background_tasks: tasks }) {
  if (!tasks) return false;
  const running = tasks.filter(({ type }) => type === 'shell' || type === 'monitor');
  const ids = new Set(running.map(({ id }) => id));
  const ended = [...scripts.keys()].filter((id) => !ids.has(id));
  const missed = running.filter(({ id }) => !scripts.has(id));
  for (const id of ended) scripts.delete(id);
  for (const task of missed) scripts.set(task.id, scriptOf(task, null));
  return ended.length + missed.length > 0;
}

const isRunning = ({ status }) => !['completed', 'failed', 'killed'].includes(status);

/**
 * This machine by a name no proxy gets requests for, as the posts hold the
 * conversation; null where a proxy would get them under either.
 */
function directHost(proxies, exceptions) {
  if (!proxies.some(Boolean)) return '127.0.0.1';
  const lists = exceptions.filter((list) => list !== undefined).map((list) => list.split(/[\s,]+/));
  const isExcepted = (host) =>
    lists.length > 0 && lists.every((list) => list.includes(host) || list.includes('*'));
  return ['127.0.0.1', 'localhost'].find(isExcepted) ?? null;
}

export const register = (on) => {
  on('session.start', async ($, e, next) => {
    const started = await next(e);
    // Not `$.env`: a `claude` started inside the session inherits that, and so this mod too. Only
    // the task's own session is started on the settings file that says whose it is.
    const env = await $.settings.read({ source: 'flag', key: 'env' }).catch(() => null);
    const {
      DASH_LIVE_PORT_FILE: portFile,
      DASH_LIVE_TASK: task,
      DASH_LIVE_TOKEN: token,
    } = env ?? {};
    if (!portFile || !task || !token) return started;
    const host = directHost(
      [
        await $.env.get('HTTP_PROXY'),
        await $.env.get('http_proxy'),
        await $.env.get('ALL_PROXY'),
        await $.env.get('all_proxy'),
      ],
      [await $.env.get('NO_PROXY'), await $.env.get('no_proxy')],
    );
    if (!host) return started;

    pause = (ms) => $.clock.sleep(ms);
    let port = null;
    // Null when Dash took nothing: it is closed, or on another port since it restarted.
    deliver = async (body) => {
      try {
        port ??= (await $.fs.read(portFile)).trim();
        const { ok, text } = await $.http.fetch(
          `http://${host}:${port}/mod/live?ptyId=${encodeURIComponent(task)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body,
            timeoutMs: 5000,
          },
        );
        if (ok) return JSON.parse(text);
      } catch {
        // Told apart from a refusal by nothing Dash could use.
      }
      port = null;
      isTold = false;
      return null;
    };

    const readCommands = async () => {
      const listed = (await $.command.list())
        .filter(({ name }) => !shown.get(name)?.isHidden)
        .slice(0, COMMANDS_LIMIT)
        .map(({ name, description, source }) => ({
          name,
          description: (shown.get(name)?.description ?? description).slice(0, DESCRIPTION_LIMIT),
          argumentHint: shown.get(name)?.argumentHint ?? null,
          source,
        }));
      if (JSON.stringify(listed) !== JSON.stringify(commands)) {
        commands = listed;
        isTold = false;
      }
      // Another port is a Dash that started since, which has none of it. With Dash closed there is no file.
      const at = (await $.fs.read(portFile)).trim();
      if (port !== null && at !== port) {
        port = null;
        isTold = false;
      }
      if (!isTold) changed();
    };
    const lookAtCommands = () => {
      readCommands().catch(() => {});
    };
    // Asked once per command and then remembered, by a mod loaded before this one was too.
    $.ui.invalidate('command.describe');
    $.clock.every(COMMANDS_MS, lookAtCommands);
    lookAtCommands();

    let reading = null;
    let empty = 0;
    const readAgents = async () => {
      const running = (await $.agent.list()).filter(isRunning);
      agents = running.slice(0, AGENTS_LIMIT).map((agent) => ({
        id: agent.id,
        name: agent.name ?? null,
        type: agent.type,
        description: agent.description,
        status: agent.status,
        startedAt: agent.startTime,
        tokens: agent.tokenCount,
      }));
      changed();
      empty = running.length ? 0 : empty + 1;
      if (empty < EMPTY_READINGS) return;
      reading?.cancel();
      reading = null;
    };
    watchAgents = () => {
      empty = 0;
      reading ??= $.clock.every(AGENTS_MS, readAgents);
      void readAgents();
    };
    // A mod loaded again mid-session has forgotten them.
    watchAgents();
    return started;
  });

  on('command.describe', async ($, e, next) => {
    const answer = await next(e);
    shown.set(e.command, answer);
    return answer;
  });

  // A subagent's own words are no part of the conversation: `agentId` is set on all of its events.
  on('turn.step', async function* ($, e, next) {
    const isMain = e.agentId === undefined;
    if (isMain) heed(begin);
    const stream = next(e);
    let step = await stream.next();
    while (!step.done) {
      if (isMain) heed(take, step.value);
      yield step.value;
      step = await stream.next();
    }
    if (isMain) heed(end, step.value);
    return step.value;
  });

  on('session.append', { door: ['response', 'notice', 'note', 'queue'] }, ($, e, next) => {
    if (e.door === 'queue') heedScripts(noteQueued, e);
    else if (e.agentId === undefined) heed(noteRow, e);
    return next(e);
  });

  on('tool.call', { tool: ['Bash', 'PowerShell', 'Monitor', 'TaskStop'] }, async ($, e, next) => {
    const startedAt = Date.now();
    const answer = await next(e);
    heedScripts(noteCall, e, answer, startedAt);
    return answer;
  });

  on('classic.Stop', ($, e, next) => {
    heedScripts(noteAll, e);
    return next(e);
  });

  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) noteRecorded();
    else watchAgents();
    return next(e);
  });

  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) {
      isStreaming = false;
      dropUnrecorded();
      noteRecorded();
    } else watchAgents();
    return next(e);
  });

  // `/clear`, `/resume`, `/rewind`: another conversation from here.
  on('session.load', ($, e, next) => {
    blocks = [];
    noteRecorded();
    return next(e);
  });
};
