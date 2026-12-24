// The screenshots (--shots): a PNG of each of SCREENS, numbered by its place
// there, and with --gallery one of each gallery section. cdp.mjs takes the
// review screen early in its run (before the walk leaves review mode) and the
// rest after it.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sleep } from '../instance/process.mjs';
import { appShown, EDITOR_INPUT, listedTasks, select, showProjects } from './nav.mjs';
import { closeWhatsNewNow, openWhatsNewNewest } from './whatsNew.mjs';

// Well past the slowest motion token (duration-slow, 480ms): a panel's slide is
// followed by the terminal's and the tab indicator's own layout, so nothing is mid-move.
const SETTLE_MS = 1500;
// Opening the editor slides the panels, then Monaco lays out at the new width.
const EDITOR_SETTLE_MS = 2500;
// The What's-new scene's one pass ends at 8.5 × duration-slow (4080ms).
const WHATS_NEW_SETTLE_MS = 4500;
// How long a task that is in review mode takes to say so once its terminal shows.
const REVIEW_WAIT_MS = 3000;
/** The app screens a UI change is compared by, in their files' order. */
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
const ESCAPE = { key: 'Escape', code: 'Escape' };
const TOGGLE_SIDEBAR = { key: 'b', code: 'KeyB', metaKey: true };
// The left sidebar's own button: there only while it shows (collapsed, it is a rail).
const FIND_TASK = 'button[aria-label="Find a task"]';
const HIDE_TASK_SIDEBAR = '[aria-label="Hide task sidebar"]';
const SHOW_TASK_SIDEBAR = '[aria-label="Show task sidebar"]';

/** The shot walk on the run's context `ctx`, writing into `dir`. */
export function createShots(ctx, dir) {
  const { send, inPage, until, within, check, navigate } = ctx;

  /**
   * A PNG of the window, or of `clip` (window pixels): `<nn>-<name>.png` for a
   * screen, numbered by its place in SCREENS so a skip renames none after it;
   * `<name>.png` for a gallery section.
   */
  async function shoot(name, clip, settle = SETTLE_MS) {
    await sleep(settle);
    const { data } = await send('Page.captureScreenshot', {
      format: 'png',
      ...(clip && { clip: { ...clip, scale: 1 } }),
    });
    const place = SCREENS.indexOf(name);
    const file = `${place < 0 ? '' : `${String(place + 1).padStart(2, '0')}-`}${name}.png`;
    await writeFile(join(dir, file), Buffer.from(data, 'base64'));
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
    await inPage((input) => document.querySelector(input)?.focus(), EDITOR_INPUT);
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
    await mkdir(dir, { recursive: true });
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
    await showProjects(ctx);
    const [task] = (await listedTasks(ctx, 1)) ?? [];
    if (!task) return missed('screens', 'no task listed');
    await select(ctx, task);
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
    await appShown(ctx);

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
      await inPage(() => {
        void window.__dashSmoke.confirm({
          title: 'Discard changes?',
          message: 'Unsaved edits are lost.',
          confirmLabel: 'Discard',
          destructive: true,
        });
      });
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
    await send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    try {
      if (await openWhatsNewNewest(inPage)) await shoot('whats-new-reduced', undefined, 120);
      await closeWhatsNewNow(inPage, until);
    } finally {
      await send('Emulation.setEmulatedMedia', { features: [] });
    }
  }

  /**
   * Each gallery section, the window made as tall as the gallery so none is cut.
   * The metrics and the clip are in window pixels, the page's boxes in CSS
   * pixels: Dash's UI zoom (webFrame) is the factor between them.
   */
  async function gallerySections() {
    await navigate('/?gallery');
    await until(() => document.querySelectorAll('section:has(> h2)').length);
    const { zoom } = (await send('Page.getLayoutMetrics')).cssVisualViewport;
    const { width, height } = await inPage(() => ({
      width: window.innerWidth,
      height: document.querySelector('#root > div')?.scrollHeight ?? window.innerHeight,
    }));
    await send('Emulation.setDeviceMetricsOverride', {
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
      await send('Emulation.clearDeviceMetricsOverride');
      await navigate('/');
      await appShown(ctx);
    }
  }

  /** The app screens, then with `gallery` each gallery section. */
  async function takeShots({ gallery }) {
    await mkdir(dir, { recursive: true });
    await screens();
    if (gallery) await gallerySections();
  }

  return { reviewShot, takeShots };
}
