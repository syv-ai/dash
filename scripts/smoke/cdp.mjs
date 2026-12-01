// The smoke run: drives a dev instance over CDP and checks what type-check,
// lint and the Node tests cannot see: a view that no longer renders, a boot
// module that did not start, a bus handler that doubled; and how dialogs
// take keys, presses and focus (dialogs.mjs).
//
//   pnpm smoke --fresh                                  a fresh fixture and instance of its own (start here)
//   node scripts/smoke/cdp.mjs [--fresh | --port <cdp port>]   (or DASH_CDP_PORT; default 9222)
//                              [--shots <dir> [--gallery]]
//
// macOS/Linux (the fixture's Claude Code stub is bash). --fresh builds a
// fixture (fixture.mjs: two git projects, a task in each, a Claude Code stub)
// in a temporary folder, compiles main, starts Vite and Electron on free ports
// beside your own Dash, runs, and stops them (instance.mjs); then starts an
// idle one and stops that. Each must quit within QUIT_BUDGET_MS of
// Browser.close. A passing run removes the folder; a failing one, or Ctrl-C,
// keeps it, with vite.log and electron.log.
//
// --shots: a PNG of each of SCREENS into <dir>, numbered by its place there;
// with --gallery, one of each gallery section too. A screen this data cannot
// reach is skipped and named: review, when the first task is in no PR's review
// mode (shot before the walk leaves it; the fixture has no forge, so always);
// the diff, unless a tracked file in the first task's folder is edited. A
// screen whose UI does not open fails.
//
// Without --fresh, keep an instance up across runs: `pnpm smoke:fixture <dir>`
// builds the same fixture in <dir> and runs Vite and Electron on it until
// Ctrl-C, printing the CDP port to pass as --port.
//
// It drives the app by DOM clicks, not mouse events, so the window needs no
// focus. Exit 0, or 1 with the list of failed checks. No dependencies: Node's
// built-in WebSocket and fetch.
//
// A step that adds a boot module or a bus channel adds it to the lists below.
// The Select's keys, pointer and Esc checks are in select.mjs; the option
// pickers' in optionPicker.mjs; Segmented's and the tab strips' in tabs.mjs;
// the issue picker's in combobox.mjs; a disabled IconButton's in buttons.mjs;
// the completion lists' (New task's `/`, the reply's @mentions) in
// suggestions.mjs; the PR badge's menu in menus.mjs; the forge offers
// (connect Azure DevOps, sign gh in) in connectForge.mjs; a swipe at each
// wheel surface in wheel.mjs; the task sidebar's view row by width in viewRow.mjs;
// a tree's focus and reveal in treeFocus.mjs; a row's hover actions by
// keyboard in swapActions.mjs; the three rails' toggle, click
// and drag in rails.mjs; the commit graph's rows in commitGraph.mjs; Task
// settings' Environment, which never holds a saved value, in taskEnv.mjs;
// the What's-new dialog's content and reveal in whatsNew.mjs; a toast's link
// through main's link opener in links.mjs.

import { writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { galleryIconButtonChecks } from './buttons.mjs';
import {
  appAzureCliChecks,
  appSignedOutGithubChecks,
  galleryConnectForgeChecks,
} from './connectForge.mjs';
import { comboboxChecks } from './combobox.mjs';
import { galleryConfirmCheckboxChecks } from './confirmCheckbox.mjs';
import { galleryStretchedChecks, noHandMadeControlChecks, taskCardChecks } from './controls.mjs';
import { commitGraphChecks } from './commitGraph.mjs';
import { galleryPrMenuChecks } from './menus.mjs';
import { AZ_SIGNED_IN_FLAG, GH_SIGNED_IN_FLAG } from './fixture.mjs';
import { launchFresh } from './instance.mjs';
import { appLinkChecks } from './links.mjs';
import { railChecks } from './rails.mjs';
import { appOptionPickerChecks, galleryOptionPickerChecks } from './optionPicker.mjs';
import { dialogSelectChecks, gallerySelectChecks } from './select.mjs';
import { swapActionChecks } from './swapActions.mjs';
import { taskEnvChecks } from './taskEnv.mjs';
import { closeWhatsNewNow, openWhatsNewNewest, whatsNewChecks } from './whatsNew.mjs';
import { treeFocusChecks } from './treeFocus.mjs';
import { viewRowChecks } from './viewRow.mjs';
import { wheelChecks } from './wheel.mjs';
import {
  editorTabChecks,
  gallerySegmentedChecks,
  galleryTabChecks,
  taskSidebarTabChecks,
  terminalTabChecks,
} from './tabs.mjs';
import { dialogChecks } from './dialogs.mjs';
import { suggestionChecks } from './suggestions.mjs';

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
  'links',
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
  // The runtime store's feeds.
  'autoUpdate:status': 1,
  'claudeUpdate:state': 1,
  // The dev memory log's report request (D206); smoke runs a dev build.
  'devMemory:requestReport': 1,
  'memory:newCount': 1,
  'pty:activity': 1,
  'pty:statusLine': 1,
  'pty:usageLimit': 1,
  'rc:stateChanged': 1,
  'session:list': 1,
  'tokenStats:updated': 1,
  // The comments store's reload and review's summaries.
  'diffComments:changed': 2,
  // The files' tree version and the editor workspace's listing.
  'editor:treeChanged': 2,
  // The commit run's store.
  'git:commitEvent': 1,
  // A link a page sent to a new window.
  'links:incoming': 1,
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
/** What the editor's code intelligence adds once an editor has loaded (installLsp), for the page's life. */
const LSP = { 'lsp:diagnostics': 1, 'lsp:status': 1 };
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
/** Dash exits about 0.1s after Browser.close; --fresh fails a slower quit. */
const QUIT_BUDGET_MS = 1_500;

const args = process.argv.slice(2);
/** The value after `flag`, null without the flag; exits if the flag has none. */
function valueOf(flag) {
  if (!args.includes(flag)) return null;
  const value = args[args.indexOf(flag) + 1];
  if (value === undefined || value.startsWith('--')) {
    console.error(`smoke: ${flag} needs a value`);
    process.exit(2);
  }
  return value;
}
const fresh = args.includes('--fresh');
if (fresh && valueOf('--port')) {
  console.error('smoke: --fresh starts its own instance; drop --port');
  process.exit(2);
}
const shotsDir = valueOf('--shots');
const galleryShots = args.includes('--gallery');
if (galleryShots && !shotsDir) {
  console.error('smoke: --gallery needs --shots <dir>');
  process.exit(2);
}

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

const instance = fresh ? await launchFresh() : null;
const port = instance?.port ?? valueOf('--port') ?? process.env.DASH_CDP_PORT ?? '9222';
const cdp = await connect().catch(async (error) => {
  await instance?.stop({ keep: true });
  throw error;
});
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

/** Poll `fn` in the page until it returns something truthy; undefined after `ms`. */
async function within(ms, fn, ...fnArgs) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await inPage(fn, ...fnArgs).catch(() => undefined); // mid-navigation: no context yet
    if (value) return value;
    await sleep(150);
  }
  return undefined;
}
const until = (fn, ...fnArgs) => within(WAIT_MS, fn, ...fnArgs);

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
 * selected task's project has git (only then does the task sidebar offer History),
 * and the language servers' feeds once an editor has loaded in the page.
 */
async function checkBus(when, expected = CHANNELS) {
  const shown =
    expected === CHANNELS
      ? await inPage(() => ({
          drawer: !!document.querySelector('.terminal-drawer'),
          git: [...document.querySelectorAll('[role=tab]')].some((tab) =>
            /^History/.test(tab.innerText.trim()),
          ),
        }))
      : { drawer: false, git: false };
  const counts = await busCounts();
  // The page shows no sign of whether an editor has loaded since it opened:
  // the LSP feeds are taken as started once either has a handler, and must then be one each.
  const lsp = Object.keys(LSP).some((channel) => counts[channel]);
  const overlays = [shown.drawer && DRAWER, shown.git && GIT_WATCH, lsp && LSP].filter(Boolean);
  const problems = channelProblems(counts, plus(expected, ...overlays));
  check(
    problems.length === 0,
    `bus handlers ${when}${problems.length ? ` (${problems.join('; ')})` : ''}`,
  );
}

async function checkBoot(when, expected) {
  const started = await until(() => window.__dashBoot?.().length && window.__dashBoot());
  check(
    same(started, expected),
    `boot ran ${expected.join(', ')} once each ${when} (got ${started})`,
  );
}

/** The project list, brought out of its rail if an open editor folded the sidebar. */
const appShown = () =>
  until(() => {
    document.querySelector('[aria-label="Show sidebar"]')?.click();
    return document.querySelectorAll('[role=tree][aria-label=Projects] [role=treeitem]').length;
  });

const select = (key) =>
  inPage((k) => document.querySelector(`[role=treeitem][data-key="${k}"]`)?.click(), key);

/** The first `count` task rows' keys, unfolding projects until that many show. */
const listedTasks = (count) =>
  until(async (n) => {
    const taskKeys = () =>
      [...document.querySelectorAll('[role=treeitem][data-key^="t:"]')].map(
        (row) => row.dataset.key,
      );
    for (const fold of document.querySelectorAll(
      '[role=treeitem][data-key^="p:"] [aria-label=Expand]',
    )) {
      if (taskKeys().length >= n) break;
      fold.click();
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return taskKeys().length >= n ? taskKeys().slice(0, n) : null;
  }, count);

// ── The run ─────────────────────────────────────────────────────────────────

const origin = new URL(cdp.url).origin;

async function run() {
  check(await appShown(), 'the project list rendered');
  await checkBoot('on first load', BOOT);
  await checkBus('on first load');

  const tasks = await listedTasks(2);
  if (!check(tasks, 'two tasks are listed')) return;

  await select(tasks[0]);
  const terminal = await until(() => {
    const screen = document.querySelector('.xterm .xterm-screen');
    if (!screen || screen.clientHeight === 0) return false;
    return document.querySelectorAll('.xterm-rows > div, .xterm-screen canvas').length;
  });
  check(terminal, 'selecting a task shows a terminal with rows');

  // A task left in review mode shows the PR's files; the smoke wants the task's own.
  if (shotsDir) await reviewShot();
  await inPage(() => document.querySelector('[aria-label="Exit review"]')?.click());
  const filesOpened = await until(() => {
    const tab = [...document.querySelectorAll('[role=tab]')].find((t) =>
      /^Files/.test(t.innerText.trim()),
    );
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
  const content =
    filesOpened &&
    (await until(
      () =>
        document
          .querySelector(
            '.monaco-editor:not(.original-in-monaco-diff-editor) .lines-content > .view-lines',
          )
          ?.innerText.trim().length,
    ));
  check(content, 'opening a file shows a Monaco editor with content');
  if (content) {
    await taskSidebarTabChecks({ inPage, check });
    await editorTabChecks({ inPage, check, send: cdp.send });
  }
  await terminalTabChecks({ inPage, check, send: cdp.send });
  if (content) {
    await wheelChecks({ inPage, check, send: cdp.send });
    await treeFocusChecks({ inPage, check, send: cdp.send });
    await swapActionChecks({ inPage, check, send: cdp.send });
    await railChecks({ inPage, check });
  }
  await viewRowChecks({ inPage, check });
  await commitGraphChecks({ send: cdp.send, inPage, until, check });
  await noHandMadeControlChecks({ inPage, check }, 'a task open');
  await taskCardChecks({ send: cdp.send, inPage, until, check });

  await inPage(() => document.querySelector('[aria-label=Settings]')?.click());
  const opened = await until(() =>
    document.querySelector('[role=dialog]')?.innerText.includes('Settings'),
  );
  if (opened) await dialogSelectChecks({ inPage, check });
  await inPage(() => document.querySelector('[role=dialog] [aria-label=Close]')?.click());
  const closed = await until(() => !document.querySelector('[role=dialog]'));
  check(opened && closed, 'the settings dialog opens and closes');

  await appShown();
  for (let i = 1; i <= TASK_SWITCHES; i++) {
    const key = tasks[i % 2];
    await select(key);
    await until(
      (k) =>
        document.querySelector(`[role=treeitem][data-key="${k}"]`)?.dataset.selected === 'true',
      key,
    );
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
    () =>
      document.querySelector('#root')?.children.length &&
      !document.querySelector('[data-testid=sidebar]'),
  );
  check(gallery, 'the gallery loads');
  // The gallery boots platform too, which answers the dev memory log (D206).
  await checkBus('in the gallery', { 'devMemory:requestReport': 1 });
  await galleryFolds();
  if (gallery) {
    await gallerySelectChecks({ inPage, check });
    await galleryOptionPickerChecks({ inPage, check });
    await gallerySegmentedChecks({ inPage, check, send: cdp.send });
    await galleryTabChecks({ inPage, check, send: cdp.send });
    await galleryIconButtonChecks({ inPage, check });
    await galleryPrMenuChecks({ send: cdp.send, inPage, check });
    await galleryConnectForgeChecks({ inPage, check });
    await galleryStretchedChecks({ send: cdp.send, inPage, check });
    await galleryConfirmCheckboxChecks({ send: cdp.send, inPage, until, check });
    await noHandMadeControlChecks({ inPage, check }, 'the gallery');
  }

  await cdp.send('Page.navigate', { url: `${origin}/` });
  await sleep(500);
  check(await appShown(), 'the app is back after the gallery');
  await checkBus('after the gallery');

  await dialogChecks({ send: cdp.send, inPage, until, within, check, origin });
  check(await appShown(), 'the app is back after the dialog checks');

  await comboboxChecks({ send: cdp.send, inPage, until, check, origin });
  await cdp.send('Page.navigate', { url: `${origin}/` });
  check(await appShown(), 'the app is back after the combobox checks');

  await appOptionPickerChecks({ inPage, until, check });
  check(await appShown(), 'the app is back after the option picker checks');
  await taskEnvChecks({ inPage, until, check });
  check(await appShown(), 'the app is back after the task env checks');
  await whatsNewChecks({ send: cdp.send, inPage, until, check });
  check(await appShown(), "the app is back after the what's new checks");
  await suggestionChecks({ send: cdp.send, inPage, until, check, origin });
  check(await appShown(), 'the app is back after the suggestion checks');
  const [linkTask] = (await listedTasks(1)) ?? [];
  if (linkTask) await select(linkTask);
  await appLinkChecks({ send: cdp.send, inPage, until, within, check });
  check(await appShown(), 'the app is back after the link checks');
  const signInAz =
    instance && (() => writeFileSync(join(instance.plan.cliDir, AZ_SIGNED_IN_FLAG), ''));
  await appAzureCliChecks({ inPage, until, check, signIn: signInAz });
  // Last: it leaves the GitHub task (t2) selected, and on a fresh run its gh signed in.
  const signIn =
    instance && (() => writeFileSync(join(instance.plan.cliDir, GH_SIGNED_IN_FLAG), ''));
  await appSignedOutGithubChecks({ inPage, until, check, signIn });
}

// ── The gallery's folds ─────────────────────────────────────────────────────

const FOLDS_SECTION = 'DetailSection · DisclosureButton · Expandable';

/** Install `window.__folds` (the section's triggers) and `__foldOf(trigger)`
 *  (the `.collapse-grid` it folds: what `aria-controls` names, which a shut
 *  fold may name only while open, so each is opened once to find it; else the
 *  one beside it); the number of triggers. */
const findFolds = () =>
  until(async (title) => {
    const section = [...document.querySelectorAll('section')].find(
      (s) => s.querySelector('h2')?.innerText === title,
    );
    if (!section) return 0;
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const gridOf = (t) => {
      const named = document.getElementById(t.getAttribute('aria-controls') ?? '');
      if (named) return named.closest('.collapse-grid');
      for (let el = t.parentElement, up = 0; el && up < 2; el = el.parentElement, up++) {
        const grid = el.querySelector('.collapse-grid');
        if (grid) return grid;
      }
      return null;
    };
    const folds = [...section.querySelectorAll('[aria-expanded]')];
    const grids = new Map();
    for (const t of folds) {
      const shut = t.getAttribute('aria-expanded') === 'false';
      if (shut) t.click();
      await wait(450);
      grids.set(t, gridOf(t));
      if (shut) t.click();
      await wait(450);
    }
    window.__folds = folds;
    window.__foldOf = (t) => grids.get(t) ?? null;
    return folds.length;
  }, FOLDS_SECTION);

/**
 * Click each fold and sample it: its `aria-expanded`, its grid's transition and
 * rows, its chevron's turn, 120ms in and once settled. Each is clicked back.
 */
const sampleFolds = () =>
  inPage(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const px = (rows) => parseFloat(rows) || 0;
    const turn = (svg) => (svg ? parseFloat(getComputedStyle(svg).rotate) || 0 : null);
    const samples = [];
    for (const t of window.__folds) {
      const grid = window.__foldOf(t);
      const chevron = t.querySelector('svg');
      const before = {
        expanded: t.getAttribute('aria-expanded'),
        rows: grid && px(getComputedStyle(grid).gridTemplateRows),
        turn: turn(chevron),
      };
      t.click();
      await wait(120);
      const mid = {
        rows: grid && px(getComputedStyle(grid).gridTemplateRows),
        turn: turn(chevron),
      };
      await wait(450);
      const after = {
        expanded: t.getAttribute('aria-expanded'),
        rows: grid && px(getComputedStyle(grid).gridTemplateRows),
        turn: turn(chevron),
      };
      t.click();
      await wait(450);
      samples.push({
        name: t.innerText.replace(/\s+/g, ' ').trim(),
        duration: grid && getComputedStyle(grid).transitionDuration,
        chevronDuration: chevron && getComputedStyle(chevron).transitionDuration,
        before,
        mid,
        after,
        back: t.getAttribute('aria-expanded'),
      });
    }
    return samples;
  });

const between = (x, a, b) => x > Math.min(a, b) && x < Math.max(a, b);

/** The folds in the gallery: what they say, that they keep their children, and their motion. */
async function galleryFolds() {
  if (!check(await findFolds(), `the gallery shows "${FOLDS_SECTION}"`)) return;
  const calm = await inPage(
    () =>
      `${parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--motion-calm')) / 1000}s`,
  );
  const samples = await sampleFolds();
  check(
    samples.every(
      (s) =>
        s.after.expanded === String(s.before.expanded !== 'true') && s.back === s.before.expanded,
    ),
    `aria-expanded follows open (${samples.map((s) => `${s.name}: ${s.before.expanded}→${s.after.expanded}→${s.back}`).join('; ')})`,
  );
  const moving = samples.filter((s) => s.duration);
  check(
    moving.length >= 2 &&
      moving.every(
        (s) =>
          s.duration === calm &&
          s.chevronDuration === calm &&
          between(s.mid.rows, s.before.rows, s.after.rows) &&
          between(s.mid.turn, s.before.turn, s.after.turn),
      ),
    `the fold animates on the calm token (${calm}): rows and chevron mid-way at 120ms (${moving.map((s) => `${s.name}: ${s.duration}, rows ${Math.round(s.before.rows)}→${Math.round(s.mid.rows)}→${Math.round(s.after.rows)}, turn ${s.before.turn}→${Math.round(s.mid.turn)}→${s.after.turn}`).join('; ')})`,
  );
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  try {
    const reduced = (await sampleFolds()).filter((s) => s.duration);
    check(
      reduced.length >= 2 &&
        reduced.every(
          (s) =>
            s.duration === '0s' &&
            s.chevronDuration === '0s' &&
            s.mid.rows === s.after.rows &&
            s.mid.turn === s.after.turn,
        ),
      `the fold does not animate under reduced motion (${reduced.map((s) => `${s.name}: ${s.duration}`).join('; ')})`,
    );
  } finally {
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });
  }
  const kept = await inPage(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const field = () => document.querySelector('[aria-label="Fold keeps this"]');
    const t = window.__folds.find((f) => f.innerText.includes('Context prompt'));
    const input = field();
    const mountedShut = t.getAttribute('aria-expanded') === 'false' && !!input;
    t.click();
    await wait(450);
    input.focus();
    document.execCommand('insertText', false, 'kept');
    t.click();
    await wait(450);
    const keptShut = field() === input && input.value === 'kept';
    t.click();
    await wait(450);
    const keptOpen = field()?.value === 'kept';
    t.click();
    await wait(450);
    return { mountedShut, keptShut, keptOpen };
  });
  check(
    kept.mountedShut && kept.keptShut && kept.keptOpen,
    `children stay mounted while shut, and keep what was typed (${JSON.stringify(kept)})`,
  );
  const hidden = await inPage(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const input = document.querySelector('[aria-label="Fold keeps this"]');
    const t = window.__folds.find((f) => f.innerText.includes('Context prompt'));
    input.focus();
    const focusableShut = document.activeElement === input;
    t.click();
    await wait(16);
    const shownOpening = getComputedStyle(input).visibility === 'visible';
    t.click();
    await wait(120);
    const shownClosing = getComputedStyle(input).visibility === 'visible';
    await wait(450);
    const hiddenShut = getComputedStyle(input).visibility === 'hidden';
    return { focusableShut, shownOpening, shownClosing, hiddenShut };
  });
  check(
    !hidden.focusableShut && hidden.shownOpening && hidden.shownClosing && hidden.hiddenShut,
    `a shut fold's content is out of the Tab order, and shows while it moves (${JSON.stringify(hidden)})`,
  );
}

// ── Screenshots (--shots) ───────────────────────────────────────────────────

// Well past the slowest motion token (duration-slow, 480ms): a panel's slide is
// followed by the terminal's and the tab indicator's own layout, so nothing is mid-move.
const SETTLE_MS = 1500;
// Opening the editor slides the panels, then Monaco lays out at the new width.
const EDITOR_SETTLE_MS = 2500;
// The What's-new scene's one pass ends at 8.5 × duration-slow (4080ms).
const WHATS_NEW_SETTLE_MS = 4500;
// How long a task that is in review mode takes to say so once its terminal shows.
const REVIEW_WAIT_MS = 3000;
/** The app screens the UI plan compares step by step (U0), in their files' order. */
const SCREENS = [
  'sidebar-expanded',
  'sidebar-collapsed',
  'task-terminal',
  'editor-diff',
  'files-narrow',
  'review',
  'settings',
  'confirm-over-dialog',
  'new-task',
  'command-palette',
  'whats-new',
  'whats-new-reduced',
];

/**
 * A PNG of the window, or of `clip` (window pixels): `<nn>-<name>.png` for a
 * screen, numbered by its place in SCREENS so a skip renames none after it;
 * `<name>.png` for a gallery section.
 */
async function shoot(name, clip, settle = SETTLE_MS) {
  await sleep(settle);
  const { result } = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    ...(clip && { clip: { ...clip, scale: 1 } }),
  });
  const place = SCREENS.indexOf(name);
  const file = `${place < 0 ? '' : `${String(place + 1).padStart(2, '0')}-`}${name}.png`;
  await writeFile(join(shotsDir, file), Buffer.from(result.data, 'base64'));
  console.log(`shot  ${file}`);
}
const skip = (name, why) => console.log(`skip  ${name}: ${why}`);
/** A screen whose UI should have opened and did not. */
const missed = (name, why) => check(false, `shot ${name}: ${why}`);

/** A keydown on the focused element, so it passes the document (a dialog's
 *  Esc) on its way to the window (the app's keymap). */
const press = (init) =>
  inPage(
    (i) =>
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, ...i }),
      ),
    init,
  );
const ESCAPE = { key: 'Escape', code: 'Escape' };
const TOGGLE_SIDEBAR = { key: 'b', code: 'KeyB', metaKey: true };
// The left sidebar's own button: there only while it shows (collapsed, it is a rail).
const FIND_TASK = 'button[aria-label="Find a task"]';
const HIDE_TASK_SIDEBAR = '[aria-label="Hide task sidebar"]';
const SHOW_TASK_SIDEBAR = '[aria-label="Show task sidebar"]';
/** A DOM click on `selector`; whether it was there. */
const click = (selector) =>
  inPage((s) => {
    const el = document.querySelector(s);
    el?.click();
    return Boolean(el);
  }, selector);
/** A click the walk needs: a missing `selector` fails, so the screen after it says why. */
const clickNeeded = async (selector) => {
  if (!(await click(selector))) check(false, `the walk finds ${selector} to click`);
};
/**
 * Close the editor with Esc from inside it, as a person would. `press` goes to
 * the focused element, which after a page load is the terminal (the app
 * focuses it), and the terminal keeps Esc for the agent (keymap.ts skips text
 * fields): an Esc there leaves the editor open and the left sidebar collapsed.
 */
async function closeEditor() {
  if (!(await inPage(() => !!document.querySelector('.monaco-editor')))) return;
  await inPage(() => document.querySelector('.monaco-editor textarea')?.focus());
  await press(ESCAPE);
  check(
    await until(() => !document.querySelector('.monaco-editor')),
    'Esc in the editor closes it',
  );
}
const dialogShown = (label) =>
  until(
    (l) => [...document.querySelectorAll('[role=dialog]')].some((d) => d.innerText.includes(l)),
    label,
  );
const noDialog = () => until(() => !document.querySelector('[role=dialog], [role=alertdialog]'));

/** The review screen, on the selected task, before the walk leaves its review mode. */
async function reviewShot() {
  await mkdir(shotsDir, { recursive: true });
  // The banner's ✕, or the button of a PR that could not load.
  const inReview = await within(
    REVIEW_WAIT_MS,
    () =>
      !!document.querySelector('[aria-label="Exit review"]') ||
      [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Exit review'),
  );
  if (inReview) {
    await shoot('review');
  } else skip('review', 'the first task is not reviewing a PR (needs a reachable forge)');
}

/** The other app screens, on the first task. */
async function screens() {
  const [task] = (await listedTasks(1)) ?? [];
  if (!task) return missed('screens', 'no task listed');
  await appShown();
  await select(task);
  await until(() => document.querySelector('.xterm .xterm-screen')?.clientHeight);
  await closeEditor(); // one left open
  await shoot('sidebar-expanded');

  // Each toggle waits for the state it asks for, so every screen after starts
  // from a known layout.
  await press(TOGGLE_SIDEBAR);
  check(await until((s) => !document.querySelector(s), FIND_TASK), 'the sidebar collapses on ⌘B');
  await shoot('sidebar-collapsed');
  await press(TOGGLE_SIDEBAR);
  check(await until((s) => !!document.querySelector(s), FIND_TASK), 'the sidebar shows on ⌘B');
  await appShown();

  if (await click(HIDE_TASK_SIDEBAR)) {
    check(
      await until((s) => !!document.querySelector(s), SHOW_TASK_SIDEBAR),
      'the task sidebar hides',
    );
    await shoot('task-terminal');
    await clickNeeded(SHOW_TASK_SIDEBAR);
    check(
      await until((s) => !!document.querySelector(s), HIDE_TASK_SIDEBAR),
      'the task sidebar shows',
    );
  } else missed('task-terminal', 'no "Hide task sidebar"');

  // A changed file's row (`<section>:f:<path>` outside the all-files tree) opens its diff.
  const changed = await until(() => {
    const tab = [...document.querySelectorAll('[role=tab]')].find((t) =>
      /^Files/.test(t.innerText.trim()),
    );
    if (tab?.getAttribute('aria-selected') === 'false') tab.click();
    const row = document.querySelector(
      '[role=treeitem][data-key*=":f:"]:not([data-key^="files:"])',
    );
    row?.click();
    return Boolean(row);
  });
  if (!changed) skip('editor-diff', 'the task has no changed file');
  else if (await until(() => !!document.querySelector('.monaco-diff-editor .view-lines'))) {
    await shoot('editor-diff', undefined, EDITOR_SETTLE_MS);
  } else missed('editor-diff', 'the diff editor did not show');
  await closeEditor();
  await shoot('files-narrow');

  await clickNeeded('[aria-label=Settings]');
  if (await dialogShown('Settings')) {
    await shoot('settings');
    // The dev server serves the renderer from its root (vite.config.ts), so this is the
    // app's own platform module and its one confirm queue.
    await inPage(() =>
      import('/platform/index.ts').then(({ confirm }) => {
        void confirm({
          title: 'Discard changes?',
          message: 'Unsaved edits are lost.',
          confirmLabel: 'Discard',
          destructive: true,
        });
      }),
    );
    if (await until(() => !!document.querySelector('[role=alertdialog]'))) {
      await shoot('confirm-over-dialog');
      await inPage(() =>
        [...document.querySelectorAll('[role=alertdialog] button')]
          .find((b) => b.innerText === 'Cancel')
          ?.click(),
      );
    } else missed('confirm-over-dialog', 'the confirm did not show');
    await clickNeeded('[role=dialog] [aria-label=Close]');
  } else missed('settings', 'the dialog did not open');
  check(await noDialog(), 'no dialog is left open after Settings');

  await clickNeeded('[aria-label="New task"]');
  if (await dialogShown('New task')) await shoot('new-task');
  else missed('new-task', 'the dialog did not open');
  await press(ESCAPE);
  check(await noDialog(), 'no dialog is left open after New task');

  await clickNeeded(FIND_TASK);
  if (await until(() => !!document.querySelector('[cmdk-root]'))) await shoot('command-palette');
  else missed('command-palette', 'the finder did not open');
  await press(ESCAPE);
  check(await noDialog(), 'no dialog is left open after the task finder');

  // At rest once its scene has played, then under reduced motion just after opening.
  if (await openWhatsNewNewest(inPage)) await shoot('whats-new', undefined, WHATS_NEW_SETTLE_MS);
  else missed('whats-new', 'no bundled notes');
  await closeWhatsNewNow(inPage, until);
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  try {
    if (await openWhatsNewNewest(inPage)) await shoot('whats-new-reduced', undefined, 120);
    await closeWhatsNewNow(inPage, until);
  } finally {
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });
  }
}

/**
 * Each gallery section, the window made as tall as the gallery so none is cut.
 * The metrics and the clip are in window pixels, the page's boxes in CSS
 * pixels: Dash's UI zoom (webFrame) is the factor between them.
 */
async function gallerySections() {
  await cdp.send('Page.navigate', { url: `${origin}/?gallery` });
  await until(() => document.querySelectorAll('section:has(> h2)').length);
  const { zoom } = (await cdp.send('Page.getLayoutMetrics')).result.cssVisualViewport;
  const { width, height } = await inPage(() => ({
    width: window.innerWidth,
    height: document.querySelector('#root > div')?.scrollHeight ?? window.innerHeight,
  }));
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: Math.round(width * zoom),
    height: Math.round(height * zoom),
    deviceScaleFactor: 0,
    mobile: false,
  });
  try {
    await sleep(SETTLE_MS);
    const boxes = await inPage(() =>
      [...document.querySelectorAll('section:has(> h2)')].map((el) => {
        const { x, y, width: w, height: h } = el.getBoundingClientRect();
        return { title: el.querySelector('h2').innerText, box: { x, y, width: w, height: h } };
      }),
    );
    for (const { title, box } of boxes) {
      const slug = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const clip = Object.fromEntries(Object.entries(box).map(([k, v]) => [k, v * zoom]));
      await shoot(`gallery-${slug}`, clip);
    }
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await cdp.send('Page.navigate', { url: `${origin}/` });
    await appShown();
  }
}

async function takeShots() {
  await mkdir(shotsDir, { recursive: true });
  await screens();
  if (galleryShots) await gallerySections();
}

/** Quit a --fresh `instance`, check it took at most QUIT_BUDGET_MS, and stop it. */
async function checkQuit(instance, who) {
  const quitMs = await instance.quit();
  check(
    quitMs !== null && quitMs <= QUIT_BUDGET_MS,
    `${who} quits within ${QUIT_BUDGET_MS / 1000}s of Browser.close (${quitMs === null ? 'it did not, and was ended' : `${quitMs}ms`})`,
  );
  await instance.stop({ keep: failures.length > 0 });
}

try {
  await run();
  if (shotsDir) await takeShots();
} catch (error) {
  check(false, `the run threw: ${error.message}`);
} finally {
  cdp.close();
  if (instance) await checkQuit(instance, 'Dash after the run');
}
// An idle Dash's cleanup is quick, which is what once left it up with no
// window (main.ts, before-quit's re-issued quit); after the run it is not idle.
if (fresh) await checkQuit(await launchFresh(), 'an idle Dash');

if (failures.length > 0) {
  console.error(
    `\nsmoke: ${failures.length} failed:\n${failures.map((f) => `  - ${f}`).join('\n')}`,
  );
  process.exit(1);
}
console.log('\nsmoke: all checks passed');
