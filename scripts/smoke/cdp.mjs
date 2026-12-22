// The smoke run: drives a dev instance over CDP and checks what type-check,
// lint and the Node tests cannot see: a view that no longer renders, a boot
// module that did not start, a bus handler that doubled; and how dialogs
// take keys, presses and focus (dialogs.mjs).
//
//   pnpm smoke --fresh                                  a fresh fixture and instance of its own (start here)
//   node scripts/smoke/cdp.mjs [--fresh | --port <cdp port>]   (or DASH_CDP_PORT; default 9222)
//                              [--shots <dir> [--gallery]] [--only <group,…>]
//
// --only runs the named check groups and the setup they need (boot, a task
// selected, a file open), skipping the rest: `--only keyboard,tree` is the
// cheap run while working on those; the full walk is for before a merge. A
// wrong name exits 2 with the list.
//
// macOS/Linux (the fixture's Claude Code stub is bash). --fresh builds a
// fixture (fixture.mjs: two git projects, a task in each, a Claude Code stub)
// in a temporary folder, compiles main, starts Vite and Electron on free ports
// beside your own Dash, runs, and stops them (instance.mjs); then starts an
// idle one and stops that. Each must quit on Browser.close, its own part
// within QUIT_BUDGET_MS. A passing run removes the folder; a failing one, or
// Ctrl-C, keeps it, with vite.log and electron.log.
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
// focus. Exit 0, or 1 with the list of failed checks. CDP through
// scripts/cdp/client.mjs, which perf shares.
//
// A bus channel goes in channels.mjs; the boot order is the page's own
// (`__dashBootOrder`).
// The Select's keys, pointer and Esc checks are in select.mjs; the option
// pickers' in optionPicker.mjs; Segmented's and the tab strips' in tabs.mjs;
// the issue picker's in combobox.mjs; a disabled IconButton's in buttons.mjs;
// the completion lists' (New task's `/`, the reply's @mentions) in
// suggestions.mjs; the PR badge's menu in menus.mjs; the forge offers
// (connect Azure DevOps, sign gh in) in connectForge.mjs; a swipe at each
// wheel surface in wheel.mjs; the task sidebar's view row by width in viewRow.mjs;
// a tree's focus and reveal in treeFocus.mjs; the task sidebar's search boxes in search.mjs;
// Dash's chords in keyboard.mjs; a note on a whole file in fileNotes.mjs; a row's hover actions by
// keyboard in swapActions.mjs; the three rails' toggle, click
// and drag in rails.mjs; the commit graph's rows in commitGraph.mjs; Task
// settings' Environment, which never holds a saved value, in taskEnv.mjs;
// the What's-new dialog's content and reveal in whatsNew.mjs; the shortcut
// hints the reveal key shows in shortcutHints.mjs; the task header's model
// label in taskHeader.mjs; creating a task and starting its session in
// newTask.mjs; Dash's orchestrator in the app and through the control API in
// orchestrator.mjs; a toast's link
// through main's link opener in links.mjs; the task sidebar's Issues view in
// issues.mjs; the gallery's folds in
// galleryFolds.mjs; the screenshots in shots.mjs. Each takes the run's
// context, `ctx` below. After each group, layoutGuard.mjs checks it left the
// shell's layout as it found it.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, evaluate } from '../cdp/client.mjs';
import { cliArgs } from '../instance/cliArgs.mjs';
import { AZ_SIGNED_IN_FLAG, GH_SIGNED_IN_FLAG } from '../instance/fixture.mjs';
import { sleep } from '../instance/process.mjs';
import { galleryIconButtonChecks } from './buttons.mjs';
import { CHANNELS, DRAWER, GIT_WATCH, LSP, PER_ID } from './channels.mjs';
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
import { launchFresh } from './instance.mjs';
import { layoutGuard } from './layoutGuard.mjs';
import { fileNoteChecks } from './fileNotes.mjs';
import { keyboardChecks, switcherChecks } from './keyboard.mjs';
import { issuesChecks } from './issues.mjs';
import { appLinkChecks } from './links.mjs';
import { railChecks } from './rails.mjs';
import { appOptionPickerChecks, galleryOptionPickerChecks } from './optionPicker.mjs';
import { dialogSelectChecks, gallerySelectChecks } from './select.mjs';
import { swapActionChecks } from './swapActions.mjs';
import { taskEnvChecks } from './taskEnv.mjs';
import { taskHeaderChecks } from './taskHeader.mjs';
import { narrowWindowChecks } from './narrowWindow.mjs';
import { newTaskChecks } from './newTask.mjs';
import { orchestratorControlChecks, orchestratorUiChecks } from './orchestrator.mjs';
import { whatsNewChecks } from './whatsNew.mjs';
import { galleryFoldChecks } from './galleryFolds.mjs';
import { appShown, listedTasks, select } from './nav.mjs';
import { searchChecks } from './search.mjs';
import { createShots } from './shots.mjs';
import { settingsPageChecks } from './settingsPages.mjs';
import { shortcutHintChecks } from './shortcutHints.mjs';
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

/** `expected` plus each overlay's handlers, channel by channel. */
const plus = (expected, ...overlays) =>
  Object.fromEntries(
    [...new Set([expected, ...overlays].flatMap(Object.keys))].map((channel) => [
      channel,
      [expected, ...overlays].reduce((sum, counts) => sum + (counts[channel] ?? 0), 0),
    ]),
  );

const TASK_SWITCHES = 5;
const WAIT_MS = 15_000;
/** A reload or navigation that has not fired its load event by then fails the run. */
const LOAD_MS = 60_000;
/**
 * Dash's own part of a quit, its cleanup up to Electron's will-quit, takes
 * tens of ms; --fresh fails a slower one. The exit after it is Electron's
 * teardown, which stretches to seconds under load, so the exit is only
 * checked to happen (within instance.mjs's QUIT_MS).
 */
const QUIT_BUDGET_MS = 1_500;

/** The check groups `--only` names, in the order the walk runs them. */
const GROUPS = [
  'taskSidebarTabs',
  'editorTabs',
  'terminalTabs',
  'wheel',
  'tree',
  'search',
  'keyboard',
  'fileNotes',
  'swapAction',
  'rail',
  'viewRows',
  'commitGraph',
  'handMade',
  'taskCards',
  'shortcutHints',
  'settings',
  'switching',
  'switcher',
  'reload',
  'gallery',
  'dialogs',
  'combobox',
  'optionPicker',
  'taskEnv',
  'whatsNew',
  'taskHeader',
  'newTask',
  'narrowWindow',
  'suggestion',
  'orchestrator',
  'links',
  'azureCli',
  'github',
  'issues',
];

/** The command line: `{ fresh, port, shotsDir, galleryShots, only }`; exits 2 on a wrong one. */
function commandLine() {
  try {
    const args = cliArgs(
      ['--fresh', '--port', '--shots', '--gallery', '--only'],
      process.argv.slice(2),
    );
    const onlyList = args.value('--only', null);
    const line = {
      fresh: args.has('--fresh'),
      port: args.value('--port', null),
      shotsDir: args.value('--shots', null),
      galleryShots: args.has('--gallery'),
      only: onlyList === null ? null : new Set(onlyList.split(',').map((g) => g.trim())),
    };
    const unknown = [...(line.only ?? [])].filter((g) => !GROUPS.includes(g));
    if (unknown.length > 0) {
      throw new Error(`--only: no group ${unknown.join(', ')}; the groups: ${GROUPS.join(', ')}`);
    }
    if (line.fresh && line.port) throw new Error('--fresh starts its own instance; drop --port');
    if (line.galleryShots && !line.shotsDir) throw new Error('--gallery needs --shots <dir>');
    return line;
  } catch (error) {
    console.error(`smoke: ${error.message}`);
    process.exit(2);
  }
}
const { fresh, port: portFlag, shotsDir, galleryShots, only } = commandLine();
/** Whether `--only` (or its absence) runs this group. */
const wants = (group) => only === null || only.has(group);

// ── CDP ─────────────────────────────────────────────────────────────────────

const instance = fresh ? await launchFresh() : null;
const port = instance?.port ?? portFlag ?? process.env.DASH_CDP_PORT ?? '9222';
const cdp = await connect(port, (url) => !url.startsWith('devtools')).catch(async (error) => {
  await instance?.stop({ keep: true });
  throw error;
});

/**
 * Run `fn` in the page (with JSON-able `args`) and return its JSON-able result.
 * A failure names the call: CDP's own errors ("Promise was collected") don't say which.
 */
const inPage = async (fn, ...fnArgs) => {
  try {
    return await evaluate(cdp, `(${fn})(...${JSON.stringify(fnArgs)})`);
  } catch (error) {
    const call = String(fn).replace(/\s+/g, ' ').slice(0, 160);
    throw new Error(`${error.message} (in the page call ${call})`, { cause: error });
  }
};

/** What CDP answers an evaluate with while the page navigates: no context to run in yet. */
const CONTEXT_GONE =
  /Execution context was destroyed|Cannot find (default )?(execution )?context|Inspected target navigated or closed/;

/**
 * Poll `fn` in the page until it returns something truthy; undefined after
 * `ms`. An exception in the page throws at once; only a missing context
 * (mid-navigation) is polled through, and named if it outlasts `ms`.
 */
async function within(ms, fn, ...fnArgs) {
  const deadline = Date.now() + ms;
  let gone = null;
  while (Date.now() < deadline) {
    try {
      const value = await inPage(fn, ...fnArgs);
      if (value) return value;
      gone = null;
    } catch (error) {
      if (!CONTEXT_GONE.test(error.message)) throw error;
      gone = error;
    }
    await sleep(150);
  }
  if (gone) console.log(`      (the page had no context when the wait gave up: ${gone.message})`);
  return undefined;
}
const until = (fn, ...fnArgs) => within(WAIT_MS, fn, ...fnArgs);

const origin = new URL(cdp.url).origin;
await cdp.send('Page.enable');

/** Load `path` of the dev server's origin (null: reload the page) and resolve once its load event fires. */
async function navigate(path) {
  let timer;
  const loaded = new Promise((resolve, reject) => {
    cdp.on('Page.loadEventFired', resolve);
    timer = setTimeout(
      () => reject(new Error(`${path ?? 'the reload'} did not load within ${LOAD_MS / 1000}s`)),
      LOAD_MS,
    );
  });
  loaded.catch(() => {}); // awaited below; a timeout during `send` is not unhandled
  try {
    if (path === null) await cdp.send('Page.reload');
    else {
      // A failed navigation answers with errorText and never fires a load.
      const { errorText } = await cdp.send('Page.navigate', { url: `${origin}${path}` });
      if (errorText) throw new Error(`${path} did not load: ${errorText}`);
    }
    await loaded;
  } finally {
    clearTimeout(timer);
  }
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

/** Every module of the page's boot order started, once each, in order. */
async function checkBoot(when) {
  const boot = await until(
    () =>
      window.__dashBoot?.().length && {
        started: window.__dashBoot(),
        order: window.__dashBootOrder,
      },
  );
  check(
    boot && same(boot.started, boot.order),
    `boot ran ${boot?.order?.join(', ')} once each ${when} (got ${boot?.started})`,
  );
}

/** What every check module gets: the page, the waits, the verdict and CDP. */
const ctx = { send: cdp.send, inPage, until, within, check, navigate };
/** Each check group, run if `--only` wants it, checked to leave the shell's layout as it found it. */
const group = layoutGuard(ctx, wants);

// ── The run ─────────────────────────────────────────────────────────────────

const shots = shotsDir && createShots(ctx, shotsDir);

/** The settings dialog opens, its selects take keys, every page fits it, and it closes. */
async function settingsChecks() {
  await inPage(() => document.querySelector('[aria-label=Settings]')?.click());
  const opened = await until(() =>
    document.querySelector('[role=dialog]')?.innerText.includes('Settings'),
  );
  if (opened) {
    await dialogSelectChecks(ctx);
    await settingsPageChecks(ctx);
  }
  await inPage(() => document.querySelector('[role=dialog] [aria-label=Close]')?.click());
  const closed = await until(() => !document.querySelector('[role=dialog]'));
  check(opened && closed, 'the settings dialog opens and closes');
}

/**
 * Close the active task's editor and wait for the task sidebar to settle narrow.
 * The editor's lines show while the sidebar still eases open: the close waits
 * for that to end, as a close mid-ease lands in another layout than a settled one.
 */
async function closeEditor() {
  await until(() => window.__dashSmoke.useLayout.getState().motionPhase === null);
  await inPage(() => {
    const { layout, selectActiveTask, useProjects } = window.__dashSmoke;
    const cwd = selectActiveTask(useProjects.getState())?.path;
    if (cwd) layout.actions.closeEditor(cwd);
  });
  await until(() => {
    const { selectActiveTask, useEditors, useLayout, useProjects } = window.__dashSmoke;
    const task = selectActiveTask(useProjects.getState());
    return (
      !(task && useEditors.getState().byCwd[task.path]) && useLayout.getState().motionPhase === null
    );
  });
}

/** Switching tasks back and forth leaves no bus handler behind. */
async function switchingChecks(tasks) {
  await appShown(ctx);
  for (let i = 1; i <= TASK_SWITCHES; i++) {
    const key = tasks[i % 2];
    await select(ctx, key);
    await until(
      (k) =>
        document.querySelector(`[role=treeitem][data-key="${k}"]`)?.dataset.selected === 'true',
      key,
    );
    await sleep(400);
  }
  await checkBus(`after switching tasks ${TASK_SWITCHES} times`);
}

async function run() {
  check(await appShown(ctx), 'the project list rendered');
  await checkBoot('on first load');
  await checkBus('on first load');

  const tasks = await listedTasks(ctx, 2);
  if (!check(tasks, 'two tasks are listed')) return;

  await select(ctx, tasks[0]);
  const terminal = await until(() => {
    const screen = document.querySelector('.xterm .xterm-screen');
    if (!screen || screen.clientHeight === 0) return false;
    return document.querySelectorAll('.xterm-rows > div, .xterm-screen canvas').length;
  });
  check(terminal, 'selecting a task shows a terminal with rows');

  // A task left in review mode shows the PR's files; the smoke wants the task's own.
  if (shots) await shots.reviewShot();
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
    // The walk opened a file; these two close it, and the groups after run
    // narrow. Without either (`--only`), the editor closes here instead, so a
    // group run alone finds the layout the walk gives it. An open editor has
    // the app sidebar's room and a wide task sidebar; closing it gives both back.
    await group('taskSidebarTabs', () => taskSidebarTabChecks(ctx), {
      leaves: ['editor', 'sidebar', 'changes'],
    });
    if (!wants('taskSidebarTabs')) await closeEditor();
    await group('editorTabs', () => editorTabChecks(ctx), { leaves: ['editor'] });
    if (!wants('editorTabs')) await closeEditor();
  }
  await group('terminalTabs', () => terminalTabChecks(ctx));
  if (content) {
    await group('wheel', () => wheelChecks(ctx));
    await group('tree', () => treeFocusChecks(ctx));
    await group('search', () => searchChecks(ctx));
    await group('keyboard', () => keyboardChecks(ctx));
    await group('fileNotes', () => fileNoteChecks(ctx));
    await group('swapAction', () => swapActionChecks(ctx));
    await group('rail', () => railChecks(ctx));
  }
  await group('viewRows', () => viewRowChecks(ctx));
  await group('commitGraph', () => commitGraphChecks(ctx));
  await group('handMade', () => noHandMadeControlChecks(ctx, 'a task open'));
  await group('taskCards', () => taskCardChecks(ctx));
  await group('shortcutHints', () => shortcutHintChecks(ctx));

  await group('settings', settingsChecks);

  // Each ends on the other task.
  await group('switching', () => switchingChecks(tasks), { leaves: ['task'] });
  await group('switcher', () => switcherChecks(ctx), { leaves: ['task'] });

  await group('reload', async () => {
    await navigate(null);
    check(await appShown(ctx), 'the app is back after a reload');
    await checkBoot('after the reload');
    await checkBus('after the reload');
  });

  await group('gallery', async () => {
    await navigate('/?gallery');
    await checkBoot('in the gallery');
    const gallery = await until(
      () =>
        document.querySelector('#root')?.children.length &&
        !document.querySelector('[data-testid=sidebar]'),
    );
    check(gallery, 'the gallery loads');
    // The gallery boots platform too, which answers the dev memory log's report request in a dev build.
    await checkBus('in the gallery', { 'devMemory:requestReport': 1 });
    await galleryFoldChecks(ctx);
    if (gallery) {
      await gallerySelectChecks(ctx);
      await galleryOptionPickerChecks(ctx);
      await gallerySegmentedChecks(ctx);
      await galleryTabChecks(ctx);
      await galleryIconButtonChecks(ctx);
      await galleryPrMenuChecks(ctx);
      await galleryConnectForgeChecks(ctx);
      await galleryStretchedChecks(ctx);
      await galleryConfirmCheckboxChecks(ctx);
      await noHandMadeControlChecks(ctx, 'the gallery');
    }

    await navigate('/');
    check(await appShown(ctx), 'the app is back after the gallery');
    await checkBus('after the gallery');
  });

  await group('dialogs', async () => {
    await dialogChecks(ctx);
    check(await appShown(ctx), 'the app is back after the dialog checks');
  });

  await group('combobox', async () => {
    await comboboxChecks(ctx);
    await navigate('/');
    check(await appShown(ctx), 'the app is back after the combobox checks');
  });

  await group('optionPicker', async () => {
    await appOptionPickerChecks(ctx);
    check(await appShown(ctx), 'the app is back after the option picker checks');
  });
  await group('taskEnv', async () => {
    await taskEnvChecks(ctx);
    check(await appShown(ctx), 'the app is back after the task env checks');
  });
  await group('whatsNew', async () => {
    await whatsNewChecks(ctx);
    check(await appShown(ctx), "the app is back after the what's new checks");
  });
  await group('narrowWindow', () => narrowWindowChecks(ctx));
  // Ends on the second task.
  await group(
    'taskHeader',
    async () => {
      await taskHeaderChecks(ctx);
      check(await appShown(ctx), 'the app is back after the task header checks');
    },
    { leaves: ['task'] },
  );
  await group('newTask', async () => {
    await newTaskChecks(ctx, instance?.plan ?? null);
    check(await appShown(ctx), 'the app is back after the new task checks');
  });
  // Ends with no task selected: its load back from the gallery comes to none.
  await group(
    'suggestion',
    async () => {
      await suggestionChecks(ctx);
      check(await appShown(ctx), 'the app is back after the suggestion checks');
    },
    { leaves: ['task', 'changes'] },
  );
  // Ends on the first listed task.
  await group(
    'orchestrator',
    async () => {
      await orchestratorUiChecks(ctx);
      check(await appShown(ctx), 'the app is back after the orchestrator checks');
      await orchestratorControlChecks({ ...ctx, plan: instance?.plan });
    },
    { leaves: ['task'] },
  );
  // Ends with the README a preview's editor link opened, so the task sidebar
  // is as wide as an editor needs.
  await group(
    'links',
    async () => {
      const [linkTask] = (await listedTasks(ctx, 1)) ?? [];
      if (linkTask) await select(ctx, linkTask);
      await appLinkChecks(ctx);
      check(await appShown(ctx), 'the app is back after the link checks');
    },
    { leaves: ['editor', 'changes'] },
  );
  const signInAz =
    instance && (() => writeFileSync(join(instance.plan.cliDir, AZ_SIGNED_IN_FLAG), ''));
  // Ends on the Azure DevOps task, whose PR it reviewed. Signed in, that task
  // has a PRs tab, and its view row needs a wider task sidebar than the others'.
  await group('azureCli', () => appAzureCliChecks({ ...ctx, signIn: signInAz }), {
    leaves: ['task', 'changes', 'editor'],
  });
  // Last: it leaves the GitHub task (t2) selected, and on a fresh run its gh signed in.
  const signIn =
    instance && (() => writeFileSync(join(instance.plan.cliDir, GH_SIGNED_IN_FLAG), ''));
  await group('github', () => appSignedOutGithubChecks({ ...ctx, signIn }), {
    leaves: ['task'],
  });
  // After github's: it signs gh in, which that group expects signed out. Ends on
  // the Azure DevOps task.
  await group('issues', () => issuesChecks({ ...ctx, signIn, signInAz }), { leaves: ['task'] });
}

/** Quit a --fresh `instance`, check it exited and its own part took at most QUIT_BUDGET_MS, and stop it. */
async function checkQuit(instance, who) {
  const { exitMs, ownMs } = await instance.quit();
  const own = ownMs === null ? 'its quit never went through' : `its part ${ownMs}ms`;
  const exit = exitMs === null ? 'it did not exit, and was ended' : `exit ${exitMs}ms`;
  check(
    exitMs !== null && ownMs !== null && ownMs <= QUIT_BUDGET_MS,
    `${who} quits on Browser.close, its own part within ${QUIT_BUDGET_MS / 1000}s (${own}, ${exit})`,
  );
  await instance.stop({ keep: failures.length > 0 });
}

try {
  await run();
  if (shots) await shots.takeShots({ gallery: galleryShots });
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
