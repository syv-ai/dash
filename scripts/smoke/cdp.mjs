// The smoke run: drives a dev instance over CDP and checks what type-check,
// lint and the Node tests cannot see: a view that no longer renders, a boot
// module that did not start, a bus handler that doubled.
//
//   node scripts/smoke/cdp.mjs [--port <cdp port>]      (or DASH_CDP_PORT; default 9222)
//
// Start the instance first, beside your own Dash, with its own data and ports:
//
//   pnpm build:main
//   pnpm exec vite --port 3210 --strictPort &
//   DASH_USER_DATA_DIR=<a folder with a project and two tasks> DASH_DEV_URL=http://localhost:3210 \
//     pnpm exec electron dist/main/main/entry.js --dev --remote-debugging-port=9333 &
//   node scripts/smoke/cdp.mjs --port 9333
//
// The data folder needs one project with a task whose folder holds a file,
// and a second task (any project) to switch to. Set DASH_CLAUDE_BIN to a stub
// to run without Claude Code.
//
// It drives the app by DOM clicks, not mouse events, so the window needs no
// focus. Exit 0, or 1 with the list of failed checks. No dependencies: Node's
// built-in WebSocket and fetch.
//
// A step that adds a boot module or a bus channel adds it to the lists below.

/** The boot modules, in order (app/boot.ts BOOT_ORDER). */
const BOOT = [
  'platform',
  'settings',
  'runtime',
  'projects',
  'settingsSync',
  'terminal',
  'git',
  'comments',
  'commentRanges',
  'review',
  'reviewCheckout',
  'editor',
  'editorWorkspace',
  'workspaceHost',
  'layout',
  'taskSidebar',
  'tasks',
  'systemHealth',
  'ports',
  'files',
  'memory',
  'agent',
  'claudeUpdate',
  'limitsExpected',
  'control',
  'notifications',
  'wizardToasts',
  'keymap',
];
/** The gallery's (GALLERY_ORDER). */
const GALLERY_BOOT = ['platform', 'settings'];
/** Every bus channel that has handlers while the app idles, with how many. Exactly these. */
const CHANNELS = {
  'agent:scratchpadChanged': 1,
  'app:focusTask': 1,
  'app:openPr': 1,
  'app:orchestratorAccessRequest': 1,
  'app:orchestratorAccessRequestEnded': 1,
  'app:showFile': 1,
  'app:toast': 1,
  // The comments store's reload and review's summaries.
  'diffComments:changed': 2,
  // The files' tree version and the editor workspace's listing.
  'editor:treeChanged': 2,
  // The commit run's store.
  'git:commitEvent': 1,
  'memory:changed': 1,
  'ports:configChanged': 1,
  'ports:liveness': 1,
  'ports:restart-task': 1,
  'ports:service:changed': 1,
  'ports:tui:migrated': 1,
  'projects:changed': 1,
  'systemHealth:alert': 1,
  'systemHealth:snapshot': 1,
  'tasks:changed': 1,
  'tasks:noticeHeld': 1,
  'wizard:dismiss': 1,
  'wizard:show': 1,
};
/** What a shown task's terminal drawer adds on top: its one tab feed (drawerTabsFeed), however often it was switched to. */
const DRAWER = { 'drawerTabs:changed': 1, 'ports:service:changed': 1, 'ports:service:focusTab': 1 };
/** What the active task's git status watch adds when its project has git: it hears git's changes and the tree's. */
const GIT_WATCH = { 'editor:treeChanged': 1, 'git:fileChanged': 1 };
/** `expected` plus each overlay's handlers, channel by channel. */
const plus = (expected, ...overlays) =>
  Object.fromEntries(
    [...new Set([expected, ...overlays].flatMap(Object.keys))].map((channel) => [
      channel,
      [expected, ...overlays].reduce((sum, counts) => sum + (counts[channel] ?? 0), 0),
    ]),
  );
/** Per-id channel families, whose handlers come and go with what is open. */
const PER_ID = [/^pty:(data|exit):/];

const TASK_SWITCHES = 5;
const WAIT_MS = 15_000;

const args = process.argv.slice(2);
const port = args.includes('--port')
  ? args[args.indexOf('--port') + 1]
  : (process.env.DASH_CDP_PORT ?? '9222');

// ── CDP ─────────────────────────────────────────────────────────────────────

async function connect() {
  let targets;
  try {
    targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  } catch {
    throw new Error(`no CDP endpoint on port ${port}: start Dash with --remote-debugging-port`);
  }
  const page = targets.find((t) => t.type === 'page' && !t.url.startsWith('devtools'));
  if (!page) throw new Error(`no page target on port ${port}`);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('could not open the CDP socket'));
  });
  let lastId = 0;
  const pending = new Map();
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    pending.get(data.id)?.(data);
    pending.delete(data.id);
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++lastId;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  return { send, close: () => socket.close(), url: page.url };
}

const cdp = await connect();
// Timers and rAF run as if the window were in front, wherever it is.
await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
await cdp.send('Page.setWebLifecycleState', { state: 'active' });

/** Run `fn` in the page (with JSON-able `args`) and return its JSON-able result. */
async function inPage(fn, ...fnArgs) {
  const { result } = await cdp.send('Runtime.evaluate', {
    expression: `(${fn})(...${JSON.stringify(fnArgs)})`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result?.exceptionDetails) {
    const details = result.exceptionDetails;
    throw new Error(details.exception?.description ?? details.text);
  }
  return result?.result?.value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Poll `fn` in the page until it returns something truthy; undefined on timeout. */
async function until(fn, ...fnArgs) {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    const value = await inPage(fn, ...fnArgs).catch(() => undefined); // mid-navigation: no context yet
    if (value) return value;
    await sleep(150);
  }
  return undefined;
}

// ── Checks ──────────────────────────────────────────────────────────────────

const failures = [];
function check(ok, what) {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}`);
  if (!ok) failures.push(what);
  return Boolean(ok);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The bus's handlers per channel, without the per-id families, keys sorted. */
async function busCounts() {
  const counts = (await inPage(() => window.__dashBus?.counts() ?? null)) ?? {};
  return Object.fromEntries(
    Object.entries(counts)
      .filter(([channel]) => !PER_ID.some((family) => family.test(channel)))
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

/** One line per channel whose handler count is not the expected one. */
function channelProblems(counts, expected) {
  const channels = new Set([...Object.keys(counts), ...Object.keys(expected)]);
  return [...channels]
    .filter((channel) => (counts[channel] ?? 0) !== (expected[channel] ?? 0))
    .map((channel) => `${channel}: ${counts[channel] ?? 0}, expected ${expected[channel] ?? 0}`);
}

/**
 * `expected`, plus what the page shows it should add: the drawer's channels
 * while a task's terminal drawer is mounted, and the git watch's while the
 * selected task's project has git (only then does the task sidebar offer History).
 */
async function checkBus(when, expected = CHANNELS) {
  const shown =
    expected === CHANNELS
      ? await inPage(() => ({
          drawer: !!document.querySelector('.terminal-drawer'),
          git: [...document.querySelectorAll('[role=tab]')].some((tab) => /^History/.test(tab.innerText.trim())),
        }))
      : { drawer: false, git: false };
  const overlays = [shown.drawer && DRAWER, shown.git && GIT_WATCH].filter(Boolean);
  const problems = channelProblems(await busCounts(), plus(expected, ...overlays));
  check(problems.length === 0, `bus handlers ${when}${problems.length ? ` (${problems.join('; ')})` : ''}`);
}

async function checkBoot(when, expected) {
  const started = await until(() => window.__dashBoot?.().length && window.__dashBoot());
  check(same(started, expected), `boot ran ${expected.join(', ')} once each ${when} (got ${started})`);
}

/** The project list, brought out of its rail if an open editor folded the sidebar. */
const appShown = () =>
  until(() => {
    document.querySelector('[aria-label="Show sidebar"]')?.click();
    return document.querySelectorAll('[role=tree][aria-label=Projects] [role=treeitem]').length;
  });

// ── The run ─────────────────────────────────────────────────────────────────

const origin = new URL(cdp.url).origin;

async function run() {
  check(await appShown(), 'the project list rendered');
  await checkBoot('on first load', BOOT);
  await checkBus('on first load');

  // Unfold projects until two tasks show.
  const tasks = await until(async () => {
    const taskKeys = () =>
      [...document.querySelectorAll('[role=treeitem][data-key^="t:"]')].map((row) => row.dataset.key);
    for (const fold of document.querySelectorAll('[role=treeitem][data-key^="p:"] [aria-label=Expand]')) {
      if (taskKeys().length >= 2) break;
      fold.click();
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return taskKeys().length >= 2 ? taskKeys().slice(0, 2) : null;
  });
  if (!check(tasks, 'two tasks are listed')) return;

  const select = (key) =>
    inPage((k) => document.querySelector(`[role=treeitem][data-key="${k}"]`)?.click(), key);

  await select(tasks[0]);
  const terminal = await until(() => {
    const screen = document.querySelector('.xterm .xterm-screen');
    if (!screen || screen.clientHeight === 0) return false;
    return document.querySelectorAll('.xterm-rows > div, .xterm-screen canvas').length;
  });
  check(terminal, 'selecting a task shows a terminal with rows');

  // A task left in review mode shows the PR's files; the smoke wants the task's own.
  await inPage(() => document.querySelector('[aria-label="Exit review"]')?.click());
  const filesOpened = await until(() => {
    const tab = [...document.querySelectorAll('[role=tab]')].find((t) => /^Files/.test(t.innerText.trim()));
    if (!tab) return false;
    if (tab.getAttribute('aria-selected') !== 'true') tab.click();
    // A file row, in any section (`<section>:f:<path>`, files/model.ts): a
    // changed file opens the editor just as an unchanged one does. The row
    // shows no size or kind, so a text file by its extension (an empty,
    // binary or large one shows no lines), else any.
    const rows = [...document.querySelectorAll('[role=treeitem][data-key*=":f:"]')];
    const text = /\.(ts|tsx|js|mjs|cjs|jsx|json|md|txt|css|html|ya?ml|toml|py|sh)$/i;
    const row = rows.find((r) => text.test(r.dataset.key)) ?? rows[0];
    row?.click();
    return Boolean(row);
  });
  // The editor's own lines: the inline diff's deleted-lines zone and the
  // original side have `.view-lines` too.
  const content = filesOpened && (await until(() =>
    document
      .querySelector('.monaco-editor:not(.original-in-monaco-diff-editor) .lines-content > .view-lines')
      ?.innerText.trim().length,
  ));
  check(content, 'opening a file shows a Monaco editor with content');

  await inPage(() => document.querySelector('[aria-label=Settings]')?.click());
  const opened = await until(() => document.querySelector('[role=dialog]')?.innerText.includes('Settings'));
  await inPage(() => document.querySelector('[role=dialog] [aria-label=Close]')?.click());
  const closed = await until(() => !document.querySelector('[role=dialog]'));
  check(opened && closed, 'the settings dialog opens and closes');

  await appShown();
  for (let i = 1; i <= TASK_SWITCHES; i++) {
    const key = tasks[i % 2];
    await select(key);
    await until((k) => document.querySelector(`[role=treeitem][data-key="${k}"]`)?.dataset.selected === 'true', key);
    await sleep(400);
  }
  await checkBus(`after switching tasks ${TASK_SWITCHES} times`);

  await cdp.send('Page.reload');
  await sleep(500);
  check(await appShown(), 'the app is back after a reload');
  await checkBoot('after the reload', BOOT);
  await checkBus('after the reload');

  await cdp.send('Page.navigate', { url: `${origin}/?gallery` });
  await sleep(500);
  await checkBoot('in the gallery', GALLERY_BOOT);
  const gallery = await until(
    () => document.querySelector('#root')?.children.length && !document.querySelector('[data-testid=sidebar]'),
  );
  check(gallery, 'the gallery loads');
  await checkBus('in the gallery', {});

  await cdp.send('Page.navigate', { url: `${origin}/` });
  await sleep(500);
  check(await appShown(), 'the app is back after the gallery');
  await checkBus('after the gallery');
}

try {
  await run();
} catch (error) {
  check(false, `the run threw: ${error.message}`);
} finally {
  cdp.close();
}

if (failures.length > 0) {
  console.error(`\nsmoke: ${failures.length} failed:\n${failures.map((f) => `  - ${f}`).join('\n')}`);
  process.exit(1);
}
console.log('\nsmoke: all checks passed');
