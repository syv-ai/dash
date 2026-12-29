// What is recorded: per scenario the keys sent and the screens kept. A string is
// sent as it is, `until` waits for a line, `shot` keeps the screen under a name.
// Nothing waits on a fixed time: a slower machine must record the same.
// With `transcript` the session's file is kept too, as it is after the last step;
// with `dashMod` the session runs Dash's own mod, and the shape of its posts is kept.

const ENTER = '\r';
const ESC = '\x1b';
const TAB = '\t';
const SHIFT_TAB = '\x1b[Z';
const UP = '\x1b[A';
const DOWN = '\x1b[B';
const RIGHT = '\x1b[C';
const BACKSPACE = '\x7f';
const CLEAR_LINE = '\x15';
const PANE_FOCUS = '\x18\t';

/** Wait until `times` lines on screen match. */
const until = (pattern, times = 1) => ({ until: pattern, times });
const shot = (name) => ({ shot: name });
const paste = (text) => `\x1b[200~${text}\x1b[201~`;
const say = (text) => [text, ENTER];
const PROMPT = until(/^Select with numbers /);
const DONE = until(/^claude: Done, the tool ran\.$/);
/** The `n`th turn is over, the one every session starts with counted. */
const turns = (n) => until(/^\S+ for .+ · done /, n);

/** A command's panel as it opens. */
const panel = (command, ready = /\bto (save and )?(close|cancel)( · |$)/) => ({
  steps: [...say(command), until(ready), shot('open')],
});

const inTurn = (command) => [
  ...say('please TALK_SLOWLY'),
  until(/^claude: word1 /),
  ...say(command),
  shot('open'),
];

export const SCENARIOS = {
  compose: {
    steps: [
      shot('empty'),
      'a draft',
      shot('draft'),
      ENTER,
      turns(2),
      paste('one\ntwo\nthree'),
      shot('lines'),
      ENTER,
      turns(3),
      paste(Array.from({ length: 12 }, (_, i) => `l${i + 1}`).join('\n')),
      shot('pasted'),
    ],
  },
  mode: { steps: [SHIFT_TAB, shot('accept-edits'), SHIFT_TAB, shot('plan')] },
  shell: {
    transcript: true,
    steps: ['!', shot('empty'), 'echo hi', shot('draft'), ENTER, turns(2), shot('ran')],
  },
  suggestions: {
    steps: ['/', 'mo', shot('slash'), DOWN, shot('slash-rows')],
  },
  mentions: { steps: ['@', 'a', DOWN, shot('rows')] },
  busy: {
    transcript: true,
    steps: [
      ...say('please TALK_SLOWLY'),
      until(/^claude: word1 /),
      shot('replying'),
      ...say('second one'),
      shot('queued'),
      ESC,
      turns(2),
      shot('interrupted'),
    ],
  },
  'side-question': {
    steps: [...say('/btw what is this'), until(/^c to copy · /), shot('answered')],
  },
  'side-question-in-turn': {
    steps: [
      ...say('please TALK_SLOWLY'),
      until(/^claude: word1 /),
      ...say('/btw what is this'),
      until(/^Answering…$/),
      shot('open'),
    ],
  },
  permission: {
    transcript: true,
    steps: [
      ...say('please RUN_TOOL'),
      PROMPT,
      shot('open'),
      '1',
      shot('digit'),
      TAB,
      'use a better name',
      shot('note'),
      ENTER,
      DONE,
      shot('done'),
    ],
  },
  'permission-long-chat': {
    steps: [
      ...say('please TALK_LONG'),
      until(/^- line 500$/),
      ...say('please RUN_TOOL'),
      PROMPT,
      shot('open'),
    ],
  },
  // Claude Code prints what an MCP tool is given as it is, whatever its lines look like.
  'permission-posing': { steps: [...say('please CALL_POSING'), PROMPT, shot('open')] },
  // With text in its box Claude Code asks, but takes no answer.
  'permission-behind-text': {
    steps: [
      ...say('please RUN_LATE'),
      ...say('queued words'),
      until(/^Queued /),
      UP,
      shot('taken-back'),
      until(/^Send or clear your message to answer/),
      shot('waiting'),
      CLEAR_LINE,
      PROMPT,
      shot('open'),
    ],
  },
  'permission-refused': {
    transcript: true,
    steps: [...say('please RUN_TOOL'), PROMPT, ESC, until(/^\$/)],
  },
  edit: {
    transcript: true,
    steps: [...say('please EDIT_FILE'), PROMPT, shot('open'), '1', ENTER, DONE],
  },
  'permission-lines': { steps: [...say('please RUN_LINES'), PROMPT, shot('open')] },
  overwrite: { steps: [...say('please OVERWRITE_FILE'), PROMPT, shot('open')] },
  write: { steps: [...say('please WRITE_FILE'), PROMPT, shot('open')] },
  fetch: { steps: [...say('please FETCH_PAGE'), PROMPT, shot('open')] },
  'read-outside': { steps: [...say('please READ_OUTSIDE'), PROMPT, shot('open')] },
  // Alone, a question has another first line, and here a tool's output right above it.
  'question-alone': {
    steps: [...say('please ASK_ONE'), PROMPT, shot('open'), '1', ENTER, DONE],
  },
  'question-alone-several': {
    steps: [
      ...say('please ASK_SIZES'),
      PROMPT,
      shot('open'),
      '1',
      ',',
      '3',
      ENTER,
      shot('other'),
      'teal',
      ENTER,
      shot('sent'),
    ],
  },
  question: {
    transcript: true,
    steps: [
      ...say('please ASK'),
      PROMPT,
      shot('one'),
      '3',
      ENTER,
      'teal',
      shot('other'),
      ENTER,
      until(/^> Which sizes\?$/),
      shot('several'),
      // Several digits in one write are dropped.
      '1,2',
      ENTER,
      shot('refused'),
      '1',
      ',',
      '2',
      ENTER,
      shot('review'),
      'y',
      ENTER,
      DONE,
    ],
  },
  plan: {
    transcript: true,
    mode: 'plan',
    steps: [
      ...say('please MAKE_PLAN'),
      PROMPT,
      shot('open'),
      '3',
      ENTER,
      'needs tests',
      shot('feedback'),
      ENTER,
      DONE,
    ],
  },
  'plan-posing': {
    mode: 'plan',
    steps: [...say('please MAKE_POSING_PLAN'), PROMPT, shot('open')],
  },
  'plan-approved': {
    transcript: true,
    mode: 'plan',
    steps: [...say('please MAKE_PLAN'), PROMPT, '2', ENTER, DONE],
  },
  subagent: {
    transcript: true,
    steps: [
      ...say('please START_AGENT'),
      PROMPT,
      shot('permission'),
      '1',
      ENTER,
      // The first greeting, and the answer to word that it ended.
      until(/^claude: Hello from the mock\.$/, 2),
    ],
  },
  'subagent-running': {
    steps: [...say('please START_SLOW_AGENT'), DONE, DOWN, DOWN, shot('list'), ENTER, shot('view')],
  },
  'background-shell': {
    steps: [
      ...say('please RUN_BACKGROUND'),
      DONE,
      shot('running'),
      // One task opens as itself, two as a list.
      ...say('/tasks'),
      until(/esc to close$/),
      shot('task'),
      ESC,
      ...say('please RUN_BACKGROUND'),
      turns(3),
      ...say('/tasks'),
      until(/esc to close$/),
      shot('tasks'),
    ],
  },
  // Of two kinds, each stands under its heading, and one has a menu before its view.
  'background-mixed': {
    steps: [
      ...say('please RUN_BACKGROUND'),
      DONE,
      ...say('please START_SLOW_AGENT'),
      until(/^◯ /),
      ...say('/tasks'),
      PROMPT,
      shot('list'),
      '2',
      ENTER,
      shot('menu'),
      '1',
      ENTER,
      shot('view'),
    ],
  },
  'background-shell-stopped': {
    transcript: true,
    steps: [
      ...say('please RUN_BACKGROUND'),
      DONE,
      ...say('/tasks'),
      until(/esc to close$/),
      'x',
      // Claude is told of it with the next message.
      ...say('second message'),
      turns(3),
    ],
  },
  'background-shell-in-turn': {
    steps: [
      ...say('please RUN_BACKGROUND'),
      DONE,
      ...say('please TALK_SLOWLY'),
      until(/^claude: word1 /),
      ...say('/tasks'),
      shot('task'),
      'x',
      shot('stopped'),
    ],
  },
  'background-shells-in-turn': {
    steps: [
      ...say('please RUN_BACKGROUND'),
      DONE,
      ...say('please RUN_LOOP'),
      turns(3),
      ...inTurn('/tasks'),
    ],
  },
  // Over a turn that runs, a command's panel stands above the message box, which stays.
  'model-in-turn': { steps: inTurn('/model') },
  'mcp-form': {
    steps: [
      ...say('please FILL_FORM'),
      PROMPT,
      '1',
      ENTER,
      until(/requests your input$/),
      shot('open'),
      RIGHT,
      shot('expanded'),
      ` `,
      DOWN,
      'rel-1',
      DOWN,
      BACKSPACE,
      '5',
      shot('typed'),
      DOWN,
      DOWN,
      DOWN,
      shot('accept'),
    ],
  },
  'mcp-url': {
    steps: [
      ...say('please OPEN_URL'),
      PROMPT,
      '1',
      ENTER,
      until(/wants to open a URL$/),
      shot('open'),
    ],
  },
  'mod-pane': {
    steps: [
      ...[...say('/parity-pane'), until(/^close panel$/), shot('open')],
      ...[PANE_FOCUS, TAB, shot('first'), TAB, shot('second')],
      ...[SHIFT_TAB, ENTER, until(/^Pressed 1$/), shot('pressed'), PANE_FOCUS],
      ...[...say('/parity-pin'), until(/^⚠ /), shot('pinned')],
      ...[...say('please TALK_SLOWLY'), until(/^claude: word1/), shot('busy')],
    ],
  },
  context: { transcript: true, steps: [...say('/context'), until(/Free space/)] },
  'dash-mod': {
    dashMod: true,
    extras: true,
    steps: [
      ...say('please RUN_BACKGROUND'),
      DONE,
      ...say('please START_SLOW_AGENT'),
      until(/^◯ .* running$/),
    ],
  },
  lists: { steps: [...say('/parity-lists'), until(/Listed\.$/)] },
  autocompact: { steps: [...panel('/autocompact').steps, RIGHT, shot('moved')] },
  config: panel('/config'),
  effort: panel('/effort'),
  help: panel('/help'),
  hooks: panel('/hooks'),
  mcp: {
    steps: [...panel('/mcp').steps, '1', ENTER, shot('server'), '1', ENTER, shot('tools')],
  },
  memory: panel('/memory'),
  model: panel('/model'),
  permissions: {
    steps: [
      ...panel('/permissions').steps,
      DOWN,
      '1',
      ENTER,
      shot('add'),
      'Bash(ls:*)',
      shot('typed'),
      ENTER,
      shot('where'),
    ],
  },
  plugins: {
    extras: true,
    steps: [
      ...say('/plugin'),
      until(/plugin-1/),
      shot('open'),
      DOWN,
      DOWN,
      shot('moved'),
      '/',
      'plugin-7',
      shot('search'),
    ],
  },
  resume: {
    steps: [
      ...say('/clear'),
      ...say('a second talk'),
      turns(1),
      ...say('/resume'),
      PROMPT,
      shot('open'),
      '\x01',
      until(/^ctrl\+a to only show current repo/),
      shot('all'),
      '\x01',
      until(/^ctrl\+a to show all projects/),
      'hi',
      until(/hi$/),
      shot('typed'),
      ENTER,
      shot('entered'),
    ],
  },
  rewind: {
    steps: [...say('second message'), ...panel('/rewind').steps, '2', ENTER, shot('restore')],
  },
  // Not named in the transcript, so its panel follows what the last command printed.
  'rewind-after-command': {
    steps: [...say('/model'), PROMPT, ESC, until(/^Kept model /), ...panel('/rewind').steps],
  },
  sandbox: { steps: [...panel('/sandbox').steps, RIGHT, shot('tab')] },
  skills: { extras: true, ...panel('/skills') },
  status: panel('/status'),
  theme: panel('/theme'),
  transcript: { steps: ['\x0f', shot('open')] },
  'rewind-history': { steps: [UP, shot('recalled')] },
};
