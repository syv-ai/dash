// What the `claude` stub's `attach` draws while a fixture shows sessions as
// conversations (`CONVERSATION_FLAG`): Claude Code's screen-reader mode, as far
// as Dash reads it. It takes a message and answers it, asks before a tool on one
// that says "run", opens a list on `/things`, and on `/sharing` a setting that
// loads first, stays open after an answer, and takes only the first option.
//
//   node conversationSession.mjs <job id> <the stub's listing>

const [jobId, listing] = process.argv.slice(2);
const { name } = JSON.parse(listing).find(({ id }) => id === jobId);
/** Longer than Dash waits for a screen to stand still. */
const LOADING_MS = 600;
const said = [];
let draft = '';
let panel = null;

const PANELS = {
  permission: () => [
    'Permission Required: Bash command',
    '> npm test',
    'Do you want to proceed?',
    '1. Yes',
    '2. No',
    `Select with numbers [1-2]. Then Enter to submit or Escape to cancel: ${panel.typed}`,
    'esc to cancel',
  ],
  setting: () => [
    'Sharing',
    ...(panel.isLoading
      ? ['Loading…', 'esc to cancel']
      : [
          `1. ${panel.chosen === '1' ? '(selected) ' : ''}Share: ON`,
          `2. ${panel.chosen === '2' ? '(selected) ' : ''}Share: OFF`,
          `Select with numbers [1-2]. Then Enter to submit or Escape to cancel: ${panel.typed}`,
          'enter to confirm · esc to cancel',
        ]),
  ],
  list: () => ['Things', 'on: first', 'off: second', '↑/↓ to navigate · esc to close'],
};

function draw() {
  const lines = panel
    ? panel.kind === 'permission'
      ? [...said, ...PANELS.permission(), ` ${name}`]
      : [...said, ` ${name}`, ...PANELS[panel.kind]()]
    : [...said, 'manual mode on', ` ${name}`, draft ? `$\u00a0 ${draft}` : '$'];
  // The list's cursor is on its row, everything else's at the end of its last line.
  const isList = panel?.kind === 'list';
  const row = isList ? said.length + 3 + panel.at : lines.length;
  const column = isList ? 1 : lines.at(-1).length + 1;
  process.stdout.write(`\x1b[2J\x1b[H${lines.join('\r\n')}\x1b[${row};${column}H`);
}

function openSetting() {
  panel = { kind: 'setting', typed: '', chosen: '2', isLoading: true };
  setTimeout(() => {
    if (panel) panel.isLoading = false;
    draw();
  }, LOADING_MS);
}

function submit() {
  if (panel?.kind === 'permission') {
    said.push(panel.typed === '1' ? 'claude: The tests pass.' : 'claude: I left it.');
    panel = null;
  } else if (panel?.kind === 'setting') {
    if (panel.typed === '1') panel.chosen = '1';
    panel.typed = '';
  } else if (!panel && draft) {
    said.push(`you: ${draft}`);
    if (draft === '/things') panel = { kind: 'list', at: 0 };
    else if (draft === '/sharing') openSetting();
    else if (/\brun\b/.test(draft)) panel = { kind: 'permission', typed: '' };
    else said.push(`claude: You said ${draft}.`);
    draft = '';
  }
}

function take(keys) {
  if (keys === '\r') submit();
  else if (keys === '\x1b') panel = null;
  else if (panel?.kind === 'list') {
    if (keys === '\x1b[B') panel.at = 1;
    if (keys === '\x1b[A') panel.at = 0;
  } else if (panel) panel.typed = keys === '\x7f' ? panel.typed.slice(0, -1) : panel.typed + keys;
  else if (keys === '\x15') draft = '';
  // eslint-disable-next-line no-control-regex -- the paste's own markers
  else draft += keys.replace(/\x1b\[20[01]~/g, '');
}

process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');
process.stdin.on('data', (keys) => {
  take(keys);
  draw();
});
draw();
