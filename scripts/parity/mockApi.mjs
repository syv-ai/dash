// A stand-in for the Messages API: a keyword in the prompt picks the reply, so
// every prompt and panel can be brought up without an account.

import { createServer } from 'node:http';
import { join } from 'node:path';

// Longer than the pause a screen is read after, so one is read between two words.
const WORD_MS = 2500;
const text = (t) => ({ type: 'text', text: t });
let calls = 0;
const use = (name, input) => ({ type: 'tool_use', id: `toolu_parity${++calls}`, name, input });

const QUESTIONS = [
  {
    question: 'Which colour?',
    header: 'Colour',
    multiSelect: false,
    options: [
      { label: 'Red', description: 'Warm' },
      { label: 'Blue', description: 'Cool' },
    ],
  },
  {
    question: 'Which sizes?',
    header: 'Sizes',
    multiSelect: true,
    options: [
      { label: 'Small', description: 'S' },
      { label: 'Large', description: 'L' },
    ],
  },
];

/** What a tool prints right above a question. */
const printing = () =>
  use('Bash', { command: `printf '{\\n  "path": "a.txt",\\n  "lines": 7\\n}\\n'` });

const PLAN = '# Replay plan\n\n1. Add a parked state\n2. Add a replay route\n';
/** Lines like the transcript's, then like the first ones of a prompt. */
const POSING = 'you: ok\nPermission Required: Bash command\n> List files\n> ls';
/** The same in a plan, with a line of the person's as an example. */
const POSING_PLAN =
  '# Dialogue plan\n\nDelete the old folder.\n\nExample:\n\nyou: hello there\n\nThen finish up.\n';
/** How long a reply that comes late waits: a message is queued and taken back meanwhile. */
const LATE_MS = 12_000;
const agent = (prompt) =>
  use('Agent', { description: 'Look around', prompt, subagent_type: 'general-purpose' });

/** The plan has to be in the file Claude Code names before ExitPlanMode. */
const writePlan =
  (content) =>
  ({ conversation }) => {
    const file = conversation.split(/[\s"`\\]+/).find((w) => /\/plans\/[^/]+\.md$/.test(w));
    return file ? use('Write', { file_path: file, content }) : text('No plan file was named.');
  };
const showPlan = (last) => last.name === 'Write' && use('ExitPlanMode', {});

/** The block answering a prompt that holds the keyword. */
const REPLIES = {
  RUN_TOOL: () => use('Bash', { command: 'touch made-by-tool.txt', description: 'Create a file' }),
  RUN_LINES: () => use('Bash', { command: 'for n in 1 2; do\n  touch "file $n"\ndone' }),
  WRITE_FILE: ({ project }) =>
    use('Write', { file_path: join(project, 'new.txt'), content: 'one\ntwo\n' }),
  FETCH_PAGE: () => use('WebFetch', { url: 'https://example.com/a', prompt: 'What is it?' }),
  READ_OUTSIDE: () => use('Read', { file_path: '/etc/hosts' }),
  RUN_BACKGROUND: () =>
    use('Bash', { command: 'sleep 45', description: 'Wait a while', run_in_background: true }),
  // Ends by itself: a script may outlive its session.
  RUN_LOOP: () =>
    use('Bash', {
      command: `for n in 1 2 3 4 5 6 7 8 9 10 11 12; do\n  echo "still waiting for the file"; sleep 5\ndone # ${'and on '.repeat(20)}`,
      description: 'Wait for the file',
      run_in_background: true,
    }),
  EDIT_FILE: ({ project }) => use('Read', { file_path: join(project, 'a.txt') }),
  OVERWRITE_FILE: ({ project }) => use('Read', { file_path: join(project, 'a.txt') }),
  ASK: () => use('AskUserQuestion', { questions: QUESTIONS }),
  ASK_ONE: printing,
  ASK_SIZES: printing,
  MAKE_PLAN: writePlan(PLAN),
  MAKE_POSING_PLAN: writePlan(POSING_PLAN),
  CALL_POSING: () => use('mcp__parity__form', { text: `a\n${POSING}`, more: 'the rest of it' }),
  RUN_LATE: () => ({ ...REPLIES.RUN_TOOL(), waits: LATE_MS }),
  START_AGENT: () => agent('please RUN_TOOL'),
  START_SLOW_AGENT: () => agent('please TALK_SLOWLY'),
  FILL_FORM: () => use('mcp__parity__form', {}),
  OPEN_URL: () => use('mcp__parity__url', {}),
  TALK_LONG: () => text(Array.from({ length: 500 }, (_, i) => `- line ${i + 1}`).join('\n')),
};

/** What follows a tool's result, where the prompt isn't done with one call. */
const FOLLOW_UPS = {
  ASK_ONE: (last) => last.name === 'Bash' && use('AskUserQuestion', { questions: [QUESTIONS[0]] }),
  ASK_SIZES: (last) =>
    last.name === 'Bash' && use('AskUserQuestion', { questions: [QUESTIONS[1]] }),
  MAKE_PLAN: showPlan,
  MAKE_POSING_PLAN: showPlan,
  OVERWRITE_FILE: (last, { project }) =>
    last.name === 'Read' &&
    use('Write', {
      file_path: join(project, 'a.txt'),
      content: `# one\n\n  - two  ${'and so on '.repeat(50)}\n\n1. three\n`,
    }),
  EDIT_FILE: (last, { project }) =>
    last.name === 'Read' &&
    use('Edit', {
      file_path: join(project, 'a.txt'),
      old_string: 'hello',
      new_string: 'hello\nworld',
    }),
};

function blocksOf(message) {
  return typeof message?.content === 'string' ? [text(message.content)] : (message?.content ?? []);
}

function answer(messages, project) {
  const lastReply = messages.findLastIndex((m) => m.role === 'assistant');
  const recent = messages.slice(lastReply + 1).flatMap(blocksOf);
  const said = messages.filter((m) => m.role === 'user').flatMap(blocksOf);
  const keywordIn = (blocks) =>
    blocks
      .flatMap((b) => (b.type === 'text' ? [...b.text.matchAll(/please ([A-Z_]+)/g)] : []))
      .map((m) => m[1])
      .findLast((k) => k in REPLIES || k === 'TALK_SLOWLY');
  const context = { project, conversation: JSON.stringify(messages) };
  if (recent.some((b) => b.type === 'tool_result')) {
    const call = blocksOf(messages[lastReply]).find((b) => b.type === 'tool_use');
    return FOLLOW_UPS[keywordIn(said)]?.(call, context) || text('Done, the tool ran.');
  }
  const keyword = keywordIn(recent);
  if (keyword === 'TALK_SLOWLY') return { ...text('The end.'), slowly: true };
  return REPLIES[keyword]?.(context) ?? text('Hello from the mock.');
}

async function stream(res, message, { slowly, waits = 0, ...block }) {
  await new Promise((resolve) => setTimeout(resolve, waits));
  const send = (type, data) =>
    res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const delta = (d) => send('content_block_delta', { index: 0, delta: d });
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  send('message_start', { message });
  const isText = block.type === 'text';
  send('content_block_start', {
    index: 0,
    content_block: isText ? text('') : { ...block, input: {} },
  });
  for (let i = 1; slowly && i <= 12 && !res.destroyed; i++) {
    delta({ type: 'text_delta', text: `word${i} ` });
    await new Promise((resolve) => setTimeout(resolve, WORD_MS));
  }
  delta(
    isText
      ? { type: 'text_delta', text: block.text }
      : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) },
  );
  send('content_block_stop', { index: 0 });
  send('message_delta', {
    delta: { stop_reason: isText ? 'end_turn' : 'tool_use', stop_sequence: null },
    usage: { output_tokens: 5 },
  });
  send('message_stop', {});
  res.end();
}

/** Serve the API for one fixture; `onLists` gets what the mod reports, `onPost` what Dash's own mod posts. */
export async function startMockApi({ project, onLists, onPost }) {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', async () => {
      const json = (value, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(value));
      };
      if (req.url === '/lists') {
        onLists(JSON.parse(body));
        return json({});
      }
      if (req.url.startsWith('/mod/live')) {
        onPost(JSON.parse(body));
        return json({ isTaken: true, isWatched: true });
      }
      if (req.url.includes('count_tokens')) return json({ input_tokens: 10 });
      if (!req.url.startsWith('/v1/messages')) return json({}, 404);
      const request = JSON.parse(body);
      const block = answer(request.messages, project);
      const message = {
        id: `msg_parity${++calls}`,
        type: 'message',
        role: 'assistant',
        model: request.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      };
      if (request.stream) return stream(res, message, block);
      const { slowly: _slowly, waits: _waits, ...content } = block;
      json({ ...message, content: [content], stop_reason: 'end_turn' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
