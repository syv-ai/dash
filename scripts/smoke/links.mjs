// Links from the app's own UI reach main's link opener, the only door to the
// OS, which classifies each again: a toast's link, the kind main raises, an
// app link a terminal prints, a Markdown link (TextLink), a link in an HTML
// preview, which both leave through the window's open handler, and a link
// through Monaco's own opener service.
// Settings › Links adds `dash-smoke`, remembers it and forgets it, and a toast's
// Settings action turns an open Settings to Links. The fixture runs with
// DASH_LINKS_DRY_RUN=1, so an https link opens nothing and says nothing, and
// `dash-smoke:` names "Smoke App" in its confirm. The settings are put back,
// and the page it writes into the open task is removed.

import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { closeEditor } from './nav.mjs';

const CONFIRM = 'Open in Smoke App?';
/** What the link flow says when a link didn't open (features/links/openLink.ts). */
const REFUSALS = ["Couldn't open the link", "Dash doesn't open", 'Dash never opens', "isn't one"];
/** The page the preview checks write into the open task. */
const PREVIEW_PAGE = 'smoke-links.html';

/** Raises a toast as main does, with a link action labelled `label`, and clicks that action. */
async function clickToastLink(label, url) {
  const { toast } = window.__dashSmoke;
  toast.fromMain({
    kind: 'info',
    title: `Smoke: ${label}`,
    action: { type: 'openUrl', label, url },
  });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 20; i++) {
    const button = [...document.querySelectorAll('button')].find(
      (b) => b.innerText.trim() === label,
    );
    if (button) {
      button.click();
      return true;
    }
    await wait(100);
  }
  return false;
}

/** Whether the link confirm titled `title` is up. */
function confirmUp(title) {
  return [...document.querySelectorAll('[role=alertdialog]')].some((d) =>
    d.innerText.includes(title),
  );
}

function cancelConfirm() {
  [...document.querySelectorAll('[role=alertdialog] button')]
    .find((b) => b.innerText.trim() === 'Cancel')
    ?.click();
}

/**
 * A What's-new note whose summary is Markdown with three TextLinks. In the app,
 * not the gallery: the gallery boots no links module to hear `links:incoming`.
 */
const MARKDOWN_NOTE = {
  version: '0.0.2',
  headline: 'Smoke links',
  summary: '[mail](mailto:a@b.dk) [app](dash-smoke://g) [script](javascript:window.__smokeRan=1)',
  steps: [],
};

/** Shows `note` in the What's-new dialog, and records every `window.open` the page makes until put back. */
function showMarkdownLinks(note) {
  window.__smokeOpened = [];
  const open = window.open;
  window.__smokeRestoreOpen = () => (window.open = open);
  window.open = (...args) => {
    window.__smokeOpened.push(String(args[0]));
    return open.apply(window, args);
  };
  const { useWhatsNew } = window.__dashSmoke;
  useWhatsNew.setState({ shown: { version: note.version, notes: [note] } });
}

/** Clicks the dialog's Markdown link labelled `label`; whether it was there. */
function clickMarkdownLink(label) {
  const a = [...document.querySelectorAll('[role=dialog] a')].find(
    (l) => l.innerText.trim() === label,
  );
  a?.click();
  return Boolean(a);
}

/** The task open in the app: its id and folder, or null. */
function activeTask() {
  const { selectActiveTask, useProjects } = window.__dashSmoke;
  const task = selectActiveTask(useProjects.getState());
  return task ? { id: task.id, path: task.path } : null;
}

/** The app link the terminal check prints. */
const TERMINAL_LINK = 'dash-smoke://terminal';

/** Whether task `id`'s drawer shell is live and shown. */
function drawerShown(id) {
  const { sessionRegistry } = window.__dashSmoke;
  const session = sessionRegistry.get(`shell:${id}`);
  return Boolean(session?.isLive && session.isShown);
}

/** Opens or shuts the terminal drawer. */
function toggleDrawer() {
  [...document.querySelectorAll('button')]
    .find((b) => b.textContent.trim() === 'Terminal')
    ?.click();
}

/**
 * Prints `link` in task `id`'s drawer shell, once it is live and shown, and
 * returns where the link's middle is on screen, or why not.
 */
async function printInDrawer(id, link) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (ok) => {
    for (let i = 0; i < 50 && !ok(); i++) await wait(100);
    return ok();
  };
  const { sessionRegistry } = window.__dashSmoke;
  const session = await until(() => {
    const s = sessionRegistry.get(`shell:${id}`);
    return s?.isLive && s.isShown ? s : null;
  });
  if (!session) return { why: 'no live drawer shell' };
  // The command line holds no link: the shell joins `dash-smoke:` and `//…` around ''.
  const [scheme, rest] = link.split('//');
  session.writeInput(`echo ${scheme}''//${rest}\r`);
  // The session's own xterm: its WebGL renderer draws rows on a canvas, so the
  // DOM has no row text to find the line in, and the session exposes no buffer.
  const term = session.terminal;
  const line = () => {
    const buffer = term.buffer.active;
    for (let y = buffer.length - 1; y >= 0; y--) {
      const text = buffer.getLine(y)?.translateToString(true) ?? '';
      if (text.trim() === link) return { y, x: text.indexOf(link) };
    }
    return null;
  };
  const at = await until(line);
  if (!at) return { why: 'the shell never printed the link' };
  term.scrollToLine(Math.max(0, at.y - term.rows + 1));
  await wait(200);
  const r = term.element.querySelector('.xterm-screen').getBoundingClientRect();
  const row = at.y - term.buffer.active.viewportY;
  return {
    x: r.left + (r.width / term.cols) * (at.x + link.length / 2),
    y: r.top + (r.height / term.rows) * (row + 0.5),
  };
}

/** Shows `path` of task `id` rendered in its editor, as `dashctl show` does. */
function showRendered(id, path) {
  const { useEditorTabs } = window.__dashSmoke;
  useEditorTabs.getState().show(id, path, { lines: null, rendered: true });
}

/**
 * Where the HTML preview's three bands are in the window, once task `id` has
 * its shown file on screen and the layout has come to rest, the frame has
 * loaded `href`, and nothing covers the bands (a toast, say); else null, or
 * with `why` what is missing. Showing a file expands the editor and then folds
 * the list column beside it to its rail, so the frame moves after it mounts;
 * under load the fold lands seconds late, and a point read before it misses
 * the frame.
 */
function previewBands(id, href, why) {
  const { RAIL_PX, useEditorTabs, useLayout } = window.__dashSmoke;
  const frame = document.querySelector('iframe[title="HTML preview"]');
  const r = frame?.getBoundingClientRect();
  const onScreen = Boolean(useEditorTabs.getState().shown[id]?.onScreen);
  // At rest: the list column folded to its rail, no panel easing, no planned motion.
  const list = document.querySelector('[data-slot=resizable-panel]#list');
  const layout = useLayout.getState();
  const atRest = {
    railed: Math.round(list?.getBoundingClientRect().width ?? -1) === RAIL_PX,
    easing: Boolean(document.querySelector('[data-slot=resizable-panel][data-animating]')),
    motion: layout.motionPhase,
  };
  const settled = atRest.railed && !atRest.easing && atRest.motion === null;
  // The frame is given one document at a time and is busy until it has loaded it.
  const holds = Boolean(
    r?.width &&
    frame.getAttribute('srcdoc')?.includes(href) &&
    frame.getAttribute('aria-busy') !== 'true',
  );
  if (!onScreen || !settled || !holds) return why ? { onScreen, atRest, holds } : null;
  const bands = [1, 3, 5].map((sixth) => ({
    x: r.x + r.width / 2,
    y: r.y + (r.height * sixth) / 6,
  }));
  const covers = bands
    .map(({ x, y }) => document.elementFromPoint(x, y))
    .filter((el) => el !== frame)
    .map((el) => `${el?.tagName} ${el?.className ?? ''}`.slice(0, 80));
  if (covers.length === 0) return bands;
  return why ? { covers } : null;
}

/** Whether the list column beside the editor is open and at rest. */
function unfolded() {
  const list = document.querySelector('[data-slot=resizable-panel]#list');
  return (
    (list?.getBoundingClientRect().width ?? 0) > window.__dashSmoke.RAIL_PX * 2 &&
    !document.querySelector('[data-slot=resizable-panel][data-animating]')
  );
}

/** The task's active editor file; with `want`, that file once it is active (else null). */
function activeFile(id, want) {
  const { useEditorTabs } = window.__dashSmoke;
  const layout = useEditorTabs.getState().layouts[id];
  const active = layout?.groups[layout.focused]?.active ?? null;
  return want === undefined || active === want ? active : null;
}

/** A page of links, each filling a band of the preview, so a press at a known point hits it. */
const bandsOf = (hrefs) =>
  hrefs
    .map(
      (href, i) =>
        `<a href="${href}" style="position:fixed;left:0;right:0;height:${100 / hrefs.length}%;top:${(i * 100) / hrefs.length}%;display:block">${href}</a>`,
    )
    .join('');

/**
 * @param {object} t the smoke run's helpers
 * @param {(method: string, params?: object) => Promise<any>} t.send CDP
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.until
 * @param {(ms: number, fn: Function, ...args: any[]) => Promise<any>} t.within
 * @param {(ok: unknown, what: string) => boolean} t.check
 */
export async function appLinkChecks({ send, inPage, until, within, check }) {
  const said = (v) => JSON.stringify(v);
  /** A trusted press: a sandboxed frame's link opens a window only on one. */
  async function press({ x, y }) {
    const at = { x, y, button: 'left', clickCount: 1 };
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...at });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...at });
  }
  const before = await inPage(() => {
    const { useSettings } = window.__dashSmoke;
    const links = useSettings.getState().links;
    const other = (scheme) => scheme !== 'dash-smoke';
    useSettings.getState().setLinks({
      ...links,
      schemes: links.schemes.filter(other),
      alwaysOpenSchemes: links.alwaysOpenSchemes.filter(other),
    });
    return links;
  });

  let page = null;
  try {
    await linkSettingsChecks({ inPage, until, within, check });
    // Whatever the Settings checks left, the checks below need `dash-smoke` added and not remembered.
    await inPage(() => {
      const { useSettings } = window.__dashSmoke;
      useSettings.getState().setLinks((l) => ({
        ...l,
        schemes: [...l.schemes, 'dash-smoke'],
        alwaysOpenSchemes: l.alwaysOpenSchemes.filter((scheme) => scheme !== 'dash-smoke'),
      }));
    });
    // The settings push reaches main over IPC: the checks below need it there.
    await until(mainAnswers, 'dash-smoke://probe', 'confirm');

    // The https link's outcome is nothing to see, so the app link after it,
    // which asks, marks when the opener has answered both: main answers its
    // link calls in order.
    const clicked = await inPage(clickToastLink, 'Smoke web link', 'https://example.com/smoke');
    const asked =
      (await inPage(clickToastLink, 'Smoke app link', 'dash-smoke://smoke')) &&
      (await until(confirmUp, CONFIRM));
    const quiet = await inPage(
      (refusals) => ({
        dialogs: document.querySelectorAll('[role=alertdialog]').length,
        refusal: refusals.find((r) => document.body.innerText.includes(r)) ?? null,
      }),
      REFUSALS,
    );
    check(
      clicked && asked && quiet.dialogs === 1 && !quiet.refusal,
      `links: a toast's https link opens through the opener with no confirm or refusal (${said({ clicked, ...quiet })})`,
    );
    check(asked, `links: a toast's dash-smoke: link asks "${CONFIRM}"`);
    await inPage(cancelConfirm);
    check(
      await until(() => !document.querySelector('[role=alertdialog]')),
      'links: Cancel closes the link confirm',
    );

    const task = await inPage(activeTask);
    if (!check(task, 'links: a task is open for the terminal and preview checks')) return;

    const openedDrawer = !(await inPage(drawerShown, task.id));
    if (openedDrawer) await inPage(toggleDrawer);
    const printed = await inPage(printInDrawer, task.id, TERMINAL_LINK);
    if (
      check(printed.x !== undefined, `links: a shell prints ${TERMINAL_LINK} (${said(printed)})`)
    ) {
      // xterm finds a link on hover, then opens it on a press at the same cell.
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: printed.x, y: printed.y });
      await until(() => document.querySelector('.terminal-drawer .xterm-cursor-pointer'));
      await press(printed);
      check(
        await until(confirmUp, CONFIRM),
        `links: a terminal's ${TERMINAL_LINK} is a link that asks "${CONFIRM}"`,
      );
      await inPage(cancelConfirm);
      await until(() => !document.querySelector('[role=alertdialog]'));
    }
    if (openedDrawer) await inPage(toggleDrawer);
    page = join(task.path, PREVIEW_PAGE);
    const readme = join(task.path, 'README.md');
    const app = 'dash-smoke://preview';
    writeFileSync(
      page,
      bandsOf([
        app,
        pathToFileURL(readme).href,
        `vscode://file${pathToFileURL(readme).pathname}:1`,
      ]),
    );
    await inPage(showRendered, task.id, PREVIEW_PAGE);
    /**
     * Presses band `i` where it is now (a confirm's exit or a late fold can
     * move the frame between presses); whether the preview came to rest to
     * press, checked as `what`.
     */
    const pressBand = async (i, what) => {
      const bands = await until(previewBands, task.id, app, false);
      if (bands) await press(bands[i]);
      return check(
        bands,
        `links: the HTML preview is at rest and uncovered to press ${what} (${said(bands ?? (await inPage(previewBands, task.id, app, true)))})`,
      );
    };
    if (!(await pressBand(0, 'its dash-smoke: link'))) return;
    check(await until(confirmUp, CONFIRM), `links: a preview's dash-smoke: link asks "${CONFIRM}"`);
    await inPage(cancelConfirm);
    await until(() => !document.querySelector('[role=alertdialog]'));

    // Chromium drops a file: popup from the frame's opaque origin before main's
    // open handler sees it. Nothing to see, so the dash-smoke: band pressed
    // after it marks when the frame's presses have reached main: it asks.
    await pressBand(1, 'its file: link');
    const marked =
      (await pressBand(0, 'its dash-smoke: link again')) && (await until(confirmUp, CONFIRM));
    const dropped = {
      ...(await inPage(
        (refusals) => ({
          dialogs: document.querySelectorAll('[role=alertdialog]').length,
          refusal: refusals.find((r) => document.body.innerText.includes(r)) ?? null,
        }),
        REFUSALS,
      )),
      active: await inPage(activeFile, task.id),
    };
    check(
      marked && dropped.dialogs === 1 && !dropped.refusal && dropped.active === PREVIEW_PAGE,
      `links: a preview's file: link opens nothing, Chromium blocking it (${said({ marked: Boolean(marked), ...dropped })})`,
    );
    await inPage(cancelConfirm);
    await until(() => !document.querySelector('[role=alertdialog]'));

    await pressBand(2, 'its editor link');
    const opened = await until(activeFile, task.id, 'README.md');
    check(
      opened,
      `links: a preview's editor link to the task's README.md opens it in Dash's editor (${opened ?? (await inPage(activeFile, task.id))})`,
    );

    await openFileRevealCheck({ inPage, until, check }, pathToFileURL(readme).href);
    await monacoOpenerChecks({ inPage, until, check });
    await markdownLinkChecks({ inPage, until, check });
    // A shown file folds the list column, and an editor closed beside a folded
    // column leaves the task sidebar on its rail: unfolded first, as a person would.
    await inPage(() => window.__dashSmoke.useListFold.getState().setListFolded(false));
    check(await until(unfolded), 'links: the list column a shown file folded unfolds beside it');
    await closeEditor({ inPage, within, check });
  } finally {
    if (page) rmSync(page, { force: true });
    await inPage((links) => window.__dashSmoke.useSettings.getState().setLinks(links), before);
  }
}

/** Markdown's links (TextLink) leave through `window.open` and main's open handler, whatever their scheme. */
async function markdownLinkChecks({ inPage, until, check }) {
  const said = (v) => JSON.stringify(v);
  const state = (refusals) => ({
    opened: window.__smokeOpened,
    dialog: Boolean(document.querySelector('[role=alertdialog]')),
    refusal: refusals.find((r) => document.body.innerText.includes(r)) ?? null,
    ran: Boolean(window.__smokeRan),
  });
  await inPage(showMarkdownLinks, MARKDOWN_NOTE);
  try {
    // The dialog's footer holds a link of its own (the notes on GitHub).
    const shown = await until(() =>
      ['mail', 'app', 'script'].every((label) =>
        [...document.querySelectorAll('[role=dialog] a')].some((a) => a.innerText.trim() === label),
      ),
    );
    if (!check(shown, "links: the What's-new note shows its three Markdown links")) return;

    // The mail and javascript: links' outcomes are nothing to see, so the app
    // link after each, which asks, marks when main has had both: its open
    // handler takes the window's requests in order.
    /** Clicks `label`, then the app link, and reads the state once that asks (cancelling it). */
    const thenAsk = async (label) => {
      await inPage(clickMarkdownLink, label);
      await inPage(clickMarkdownLink, 'app');
      const asked = Boolean(await until(confirmUp, CONFIRM));
      const seen = {
        asked,
        dialogs: await inPage(() => document.querySelectorAll('[role=alertdialog]').length),
        ...(await inPage(state, REFUSALS)),
      };
      await inPage(cancelConfirm);
      await until(() => !document.querySelector('[role=alertdialog]'));
      return seen;
    };

    // Under DASH_LINKS_DRY_RUN main opens the mail link as a web link, reaching no app.
    const mail = await thenAsk('mail');
    check(
      mail.asked && mail.opened.includes('mailto:a@b.dk') && mail.dialogs === 1 && !mail.refusal,
      `links: a Markdown mailto: link opens through the window's open handler, with no confirm or refusal (${said(mail)})`,
    );
    // Main forwards an app link back as links:incoming; the flow asks.
    check(
      mail.asked,
      `links: a Markdown dash-smoke: link asks "${CONFIRM}" (window.open → links:incoming)`,
    );

    // Chromium drops a javascript: window.open before main's open handler sees it, so it ends there.
    const script = await thenAsk('script');
    check(
      script.asked &&
        script.opened.some((url) => url.startsWith('javascript:')) &&
        !script.ran &&
        script.dialogs === 1,
      `links: a Markdown javascript: link runs nothing (${said(script)})`,
    );
  } finally {
    await inPage(() => {
      window.__smokeRestoreOpen?.();
      window.__dashSmoke.closeWhatsNew();
    });
    await until(() => !document.querySelector('[role=dialog]'));
  }
}

/**
 * The selections, [line, column], of the editors showing README.md (a diff's
 * both sides); with `want`, that one once an editor has it (else null).
 */
function readmeSelection(want) {
  const { monaco } = window.__dashSmoke;
  const sels = monaco.editor
    .getEditors()
    .filter((e) => e.getModel()?.uri.path.endsWith('/README.md') && e.getSelection())
    .map((e) => [e.getSelection().startLineNumber, e.getSelection().startColumn]);
  if (!want) return sels;
  return sels.find(([line, col]) => line === want[0] && col === want[1]) ?? null;
}

/** A `file:` link to the file already open in Dash's editor moves it to the link's line (VS Code's `#L3,2`). */
async function openFileRevealCheck({ inPage, until, check }, readmeUrl) {
  await inPage((url) => window.__dashSmoke.openLink(url), `${readmeUrl}#L3,2`);
  const at = await until(readmeSelection, [3, 2]);
  check(
    at,
    `links: a file: link (#L3,2) to the open README.md moves its editor to line 3, column 2 (${JSON.stringify(at ?? (await inPage(readmeSelection)))})`,
  );
}

/**
 * Types `value` into the field Settings › Links names "Add a link type", and
 * presses Add, or Enter with `enter`; whether the field was there.
 */
async function addLinkType(value, enter = false) {
  const label = [...document.querySelectorAll('[role=dialog] label[for]')].find(
    (el) => el.textContent.trim() === 'Add a link type',
  );
  const input = label && document.getElementById(label.htmlFor);
  if (!input) return false;
  // React keeps its own copy of the value: set it as the native setter does, then say so.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  if (enter) {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return true;
  }
  [...document.querySelectorAll('[role=dialog] button')]
    .find((b) => b.innerText.trim() === 'Add')
    ?.click();
  return true;
}

/** What describes the "Add a link type" field to a screen reader (its `aria-describedby`). */
function linkTypeDescription() {
  const label = [...document.querySelectorAll('[role=dialog] label[for]')].find(
    (el) => el.textContent.trim() === 'Add a link type',
  );
  const input = label && document.getElementById(label.htmlFor);
  const ids = input?.getAttribute('aria-describedby')?.split(' ') ?? [];
  return ids.map((id) => document.getElementById(id)?.innerText ?? '').join(' ');
}

/**
 * Whether main's opener answers `url` with `status`: a settings push has reached it.
 * A probe that asks issues a ticket and MAX_PENDING_TICKETS evicts the oldest, so never probe while a real confirm is pending.
 */
async function mainAnswers(url, status) {
  const { ipc, unwrap } = window.__dashSmoke;
  return unwrap(await ipc().invoke('links:open', { url })).status === status;
}

/** Whether the Settings dialog's text holds `text` (`shown`), or doesn't. */
function settingsShows(text, shown) {
  return (document.querySelector('[role=dialog]')?.innerText ?? '').includes(text) === shown;
}

/** Whether the Settings dialog has a button named `label`. */
function settingsHasButton(label) {
  return Boolean(document.querySelector(`[role=dialog] button[aria-label="${label}"]`));
}

/** The names of the Settings dialog's labelled buttons (a row's remove). */
function settingsButtons() {
  return [...document.querySelectorAll('[role=dialog] button[aria-label]')].map((b) =>
    b.getAttribute('aria-label'),
  );
}

/** Opens a link through the app's link port, as any click in the app does. */
function openThroughPort(url) {
  const { openLink } = window.__dashSmoke;
  void openLink(url);
}

/** The link confirm up now: its text, whether it offers a checkbox, and the focused button. */
function confirmShown() {
  const dialog = document.querySelector('[role=alertdialog]');
  if (!dialog) return null;
  return {
    text: dialog.innerText,
    checkbox: Boolean(dialog.querySelector('[role=checkbox]')),
    focused: document.activeElement?.innerText?.trim() ?? null,
  };
}

/** Ticks the confirm's checkbox, then presses `label`; whether the button was there. */
async function tickAndPress(label) {
  const dialog = document.querySelector('[role=alertdialog]');
  dialog?.querySelector('[role=checkbox]')?.click();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const button = [...(dialog?.querySelectorAll('button') ?? [])].find(
    (b) => b.innerText.trim() === label,
  );
  button?.click();
  return Boolean(button);
}

/** Whether `dash-smoke` opens without asking, in the store. */
function smokeRemembered() {
  const { useSettings } = window.__dashSmoke;
  return useSettings.getState().links.alwaysOpenSchemes.includes('dash-smoke');
}

/** Clicks the button whose text is `label`, anywhere in the window; whether there was one. */
function clickButton(label) {
  const button = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === label);
  button?.click();
  return Boolean(button);
}

/**
 * Settings › Links refuses a denied link type and adds one, a ticked "Don't ask
 * again" is kept only on Open and removed there, and a toast's Settings action
 * turns an open Settings to Links. Leaves Settings shut.
 */
async function linkSettingsChecks({ inPage, until, within, check }) {
  const said = (v) => JSON.stringify(v);
  const settle = async () => {
    await inPage(cancelConfirm);
    await until(() => !document.querySelector('[role=alertdialog]'));
  };
  await inPage(() => window.__dashSmoke.useUi.getState().openSettings());
  try {
    await until(settingsShows, 'Theme', true);
    await inPage(openThroughPort, 'foo://x');
    const toasted = await until(() =>
      [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Settings'),
    );
    const noDialog = !(await inPage(confirmShown));
    await inPage(clickButton, 'Settings');
    check(
      toasted && noDialog && (await until(settingsShows, 'Your link types', true)),
      "links: foo://x's toast action, Settings, turns an open Settings from Appearance to Links",
    );

    await inPage(addLinkType, '', true);
    check(
      !(await within(800, settingsShows, 'Type the part before the colon', true)),
      'links: Enter in the empty "Add a link type" field refuses nothing, as its disabled Add',
    );
    await inPage(addLinkType, 'ms-msdt');
    check(
      await until(settingsShows, 'Dash never opens these links', true),
      'links: Settings › Links refuses ms-msdt inline',
    );
    const description = await inPage(linkTypeDescription);
    check(
      description.includes('Dash never opens these links'),
      `links: the refusal describes the field (aria-describedby: ${said(description)})`,
    );
    await inPage(addLinkType, 'dash-smoke');
    check(
      await until(settingsHasButton, 'Remove dash-smoke:'),
      `links: Settings › Links adds dash-smoke as a row (${said(await inPage(settingsButtons))})`,
    );
    // The settings push reaches main over IPC.
    await until(mainAnswers, 'dash-smoke://probe', 'confirm');

    await inPage(openThroughPort, 'dash-smoke://x');
    const asked = await until(confirmShown);
    check(
      asked?.text.includes(CONFIRM) && asked.checkbox && asked.focused === 'Cancel',
      `links: dash-smoke://x asks "${CONFIRM}" with "Don't ask again", Cancel focused (${said(asked)})`,
    );
    await inPage(tickAndPress, 'Cancel');
    await until(() => !document.querySelector('[role=alertdialog]'));
    check(
      !(await inPage(smokeRemembered)) && (await inPage(settingsShows, 'dash-smoke: links', false)),
      `links: "Don't ask again" ticked, then Cancel, remembers nothing`,
    );

    await inPage(openThroughPort, 'dash-smoke://x');
    await until(confirmShown);
    await inPage(tickAndPress, 'Open');
    check(
      await until(settingsShows, 'dash-smoke: links', true),
      `links: "Don't ask again" ticked, then Open, lists "dash-smoke: links" under Opens without asking`,
    );
    // The answered confirm stays in the DOM through its exit, where it would read as a new one.
    await until(() => !document.querySelector('[role=alertdialog]'));
    await until(mainAnswers, 'dash-smoke://probe', 'opened');
    await inPage(openThroughPort, 'dash-smoke://y');
    const quiet = !(await within(800, confirmShown));
    check(quiet, 'links: a remembered dash-smoke://y opens with no question');
    if (!quiet) await settle();

    await inPage(() =>
      document
        .querySelector('[role=dialog] button[aria-label="Ask again about dash-smoke: links"]')
        ?.click(),
    );
    await until(settingsShows, 'dash-smoke: links', false);
    await until(mainAnswers, 'dash-smoke://probe', 'confirm');
    await inPage(openThroughPort, 'dash-smoke://z');
    check(
      (await until(confirmShown))?.text.includes(CONFIRM),
      `links: removed from Opens without asking, dash-smoke://z asks "${CONFIRM}" again`,
    );
    await settle();

    await inPage(openThroughPort, 'file:///etc/hosts');
    const hosts = await until(confirmShown);
    check(
      hosts?.text.includes('Show hosts in') && !hosts.checkbox,
      `links: file:///etc/hosts asks to show it in the file manager, with no "Don't ask again" (${said(hosts)})`,
    );
    if (hosts) await settle();
  } finally {
    await inPage(() => window.__dashSmoke.useUi.getState().closeSettings());
    await until(() => !document.querySelector('[role=dialog]'));
  }
}

/**
 * Monaco's opener service, as the editor's text, hovers and diagnostics call it,
 * hands Dash's link port the link verbatim (Monaco's public opener re-encodes a
 * query), and a `command:` link is refused (a language server's link could
 * run any editor command): a guard against a Monaco upgrade moving the opener.
 */
async function monacoOpenerChecks({ inPage, until, check }) {
  const said = (v) => JSON.stringify(v);
  const seen = await inPage(async () => {
    const { editorOpener, linksHandler, setLinkHandler } = window.__dashSmoke;
    const service = editorOpener();
    const urls = [];
    setLinkHandler(async (link) => void urls.push(link));
    try {
      await service.open('https://x/?a=1&b=2');
    } finally {
      // The links module's own handler back, so its release at teardown still matches it.
      setLinkHandler(linksHandler);
    }
    await service.open('command:type');
    return { urls };
  });
  check(
    seen?.urls?.length === 1 && seen.urls[0] === 'https://x/?a=1&b=2',
    `links: Monaco's opener service hands https://x/?a=1&b=2 to the link port verbatim (${said(seen)})`,
  );
  check(
    await until(() => document.body.innerText.includes('Dash never opens command: links')),
    "links: Monaco's opener service refuses command:type with a toast",
  );
  // The checks after this one read a refusal on screen as theirs.
  await inPage(() =>
    document.querySelectorAll('button[aria-label="Dismiss"]').forEach((b) => b.click()),
  );
  await until(() => !document.body.innerText.includes('Dash never opens command: links'));
}
