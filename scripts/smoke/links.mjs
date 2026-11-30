// Links from the app's own UI reach main's link opener (D167): a toast's link,
// the kind main raises, an app link a terminal prints, a Markdown link
// (TextLink) and a link in an HTML preview, which both leave through the
// window's open handler. The fixture runs with DASH_LINKS_DRY_RUN=1, so an
// https link opens nothing and says nothing, and `dash-smoke:` names "Smoke
// App" in its confirm. The settings it adds `dash-smoke` to are put back, and
// the page it writes into the open task is removed.

import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const CONFIRM = 'Open in Smoke App?';
/** What the link flow says when a link didn't open (features/links/openLink.ts). */
const REFUSALS = ["Couldn't open the link", "Dash doesn't open", 'Dash never opens', "isn't one"];
/** The page the preview checks write into the open task. */
const PREVIEW_PAGE = 'smoke-links.html';

/** Raises a toast as main does, with a link action labelled `label`, and clicks that action. */
async function clickToastLink(label, url) {
  const { toast } = await import('/platform/index.ts');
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
async function showMarkdownLinks(note) {
  window.__smokeOpened = [];
  const open = window.open;
  window.__smokeRestoreOpen = () => (window.open = open);
  window.open = (...args) => {
    window.__smokeOpened.push(String(args[0]));
    return open.apply(window, args);
  };
  const { useWhatsNew } = await import('/features/notifications/whatsNew.ts');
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
async function activeTask() {
  const { selectActiveTask, useProjects } = await import('/state/projects/index.ts');
  const task = selectActiveTask(useProjects.getState());
  return task ? { id: task.id, path: task.path } : null;
}

/** The app link the terminal check prints. */
const TERMINAL_LINK = 'dash-smoke://terminal';

/** Whether task `id`'s drawer shell is live and shown. */
async function drawerShown(id) {
  const { sessionRegistry } = await import('/features/terminal/browser.ts');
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
  const { sessionRegistry } = await import('/features/terminal/browser.ts');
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
async function showRendered(id, path) {
  const { useEditorTabs } = await import('/features/editor/index.ts');
  useEditorTabs.getState().show(id, path, { lines: null, rendered: true });
}

/**
 * Where the HTML preview's three bands are in the window, once it holds `href`
 * and nothing covers them (a toast, say); else null, or with `why` what covers
 * a band.
 */
function previewBands(href, why) {
  const frame = document.querySelector('iframe[title="HTML preview"]');
  const r = frame?.getBoundingClientRect();
  if (!r || r.width === 0 || !frame.getAttribute('srcdoc')?.includes(href)) return null;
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

/**
 * Loads the preview's document again. The frame sometimes mounts blank on a
 * show (its srcdoc set, its document empty), which the page can't see into.
 */
function reloadPreview() {
  const frame = document.querySelector('iframe[title="HTML preview"]');
  if (frame) frame.srcdoc = frame.getAttribute('srcdoc') ?? '';
}

/** The task's active editor file. */
async function activeFile(id) {
  const { useEditorTabs } = await import('/features/editor/index.ts');
  const layout = useEditorTabs.getState().layouts[id];
  return layout?.groups[layout.focused]?.active ?? null;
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
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const said = (v) => JSON.stringify(v);
  /** A trusted press: a sandboxed frame's link opens a window only on one. */
  async function press({ x, y }) {
    const at = { x, y, button: 'left', clickCount: 1 };
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...at });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...at });
  }
  const before = await inPage(async () => {
    const { useSettings } = await import('/state/settings/index.ts');
    const links = useSettings.getState().links;
    useSettings.getState().setLinks({ ...links, schemes: [...links.schemes, 'dash-smoke'] });
    return links;
  });
  // The settings push reaches main over IPC; give it a moment before a link needs it.
  await sleep(300);

  let page = null;
  try {
    const clicked = await inPage(clickToastLink, 'Smoke web link', 'https://example.com/smoke');
    await sleep(800);
    const quiet = await inPage(
      (refusals) => ({
        dialog: Boolean(document.querySelector('[role=alertdialog]')),
        refusal: refusals.find((r) => document.body.innerText.includes(r)) ?? null,
      }),
      REFUSALS,
    );
    check(
      clicked && !quiet.dialog && !quiet.refusal,
      `links: a toast's https link opens through the opener with no confirm or refusal (${said({ clicked, ...quiet })})`,
    );

    const asked =
      (await inPage(clickToastLink, 'Smoke app link', 'dash-smoke://smoke')) &&
      (await until(confirmUp, CONFIRM));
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
      await sleep(400);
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
    const bands = await until(previewBands, app, false);
    if (
      !check(
        bands,
        `links: the HTML preview shows its links, uncovered (${said(await inPage(previewBands, app, true))})`,
      )
    )
      return;
    const [appBand, fileBand, editorBand] = bands;

    await press(appBand);
    let retried = false;
    if (!(await within(3000, confirmUp, CONFIRM))) {
      retried = true;
      await inPage(reloadPreview);
      await sleep(1000);
      await press(appBand);
    }
    check(
      await until(confirmUp, CONFIRM),
      `links: a preview's dash-smoke: link asks "${CONFIRM}"${retried ? ' (the frame mounted blank; reloaded once)' : ''}`,
    );
    await inPage(cancelConfirm);
    await until(() => !document.querySelector('[role=alertdialog]'));

    // Chromium drops a file: popup from the frame's opaque origin before main's open handler sees it.
    await press(fileBand);
    await sleep(1500);
    const dropped = {
      ...(await inPage(
        (refusals) => ({
          dialog: Boolean(document.querySelector('[role=alertdialog]')),
          refusal: refusals.find((r) => document.body.innerText.includes(r)) ?? null,
        }),
        REFUSALS,
      )),
      active: await inPage(activeFile, task.id),
    };
    check(
      !dropped.dialog && !dropped.refusal && dropped.active === PREVIEW_PAGE,
      `links: a preview's file: link opens nothing, Chromium blocking it (${said(dropped)})`,
    );

    await press(editorBand);
    let opened = null;
    for (let i = 0; i < 20 && opened !== 'README.md'; i++) {
      await sleep(250);
      opened = await inPage(activeFile, task.id);
    }
    check(
      opened === 'README.md',
      `links: a preview's editor link to the task's README.md opens it in Dash's editor (${opened})`,
    );

    await openFileRevealCheck({ inPage, until, check }, pathToFileURL(readme).href);
    await markdownLinkChecks({ inPage, until, check });
  } finally {
    if (page) rmSync(page, { force: true });
    await inPage(async (links) => {
      const { useSettings } = await import('/state/settings/index.ts');
      useSettings.getState().setLinks(links);
    }, before);
  }
}

/** Markdown's links (TextLink) leave through `window.open` and main's open handler, whatever their scheme. */
async function markdownLinkChecks({ inPage, until, check }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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

    // Under DASH_LINKS_DRY_RUN main opens the mail link as a web link, reaching no app.
    await inPage(clickMarkdownLink, 'mail');
    await sleep(800);
    const mail = await inPage(state, REFUSALS);
    check(
      mail.opened.includes('mailto:a@b.dk') && !mail.dialog && !mail.refusal,
      `links: a Markdown mailto: link opens through the window's open handler, with no confirm or refusal (${said(mail)})`,
    );

    // Main forwards an app link back as links:incoming; the flow asks.
    await inPage(clickMarkdownLink, 'app');
    check(
      await until(confirmUp, CONFIRM),
      `links: a Markdown dash-smoke: link asks "${CONFIRM}" (window.open → links:incoming)`,
    );
    await inPage(cancelConfirm);
    await until(() => !document.querySelector('[role=alertdialog]'));

    // Chromium drops a javascript: window.open before main's open handler sees it, so it ends there.
    await inPage(clickMarkdownLink, 'script');
    await sleep(800);
    const script = await inPage(state, REFUSALS);
    check(
      script.opened.at(-1)?.startsWith('javascript:') && !script.ran && !script.dialog,
      `links: a Markdown javascript: link runs nothing (${said(script)})`,
    );
  } finally {
    await inPage(async () => {
      window.__smokeRestoreOpen?.();
      const { closeWhatsNew } = await import('/features/notifications/whatsNew.ts');
      closeWhatsNew();
    });
    await until(() => !document.querySelector('[role=dialog]'));
  }
}

/**
 * The selections, [line, column], of the editors showing README.md (a diff's
 * both sides); with `want`, that one once an editor has it (else null).
 */
async function readmeSelection(want) {
  const { monaco } = await import('/features/editor/monaco-workers.ts');
  const sels = monaco.editor
    .getEditors()
    .filter((e) => e.getModel()?.uri.path.endsWith('/README.md') && e.getSelection())
    .map((e) => [e.getSelection().startLineNumber, e.getSelection().startColumn]);
  if (!want) return sels;
  return sels.find(([line, col]) => line === want[0] && col === want[1]) ?? null;
}

/** A `file:` link to the file already open in Dash's editor moves it to the link's line (VS Code's `#L3,2`). */
async function openFileRevealCheck({ inPage, until, check }, readmeUrl) {
  await inPage(async (url) => {
    const { openLink } = await import('/platform/index.ts');
    await openLink(url);
  }, `${readmeUrl}#L3,2`);
  const at = await until(readmeSelection, [3, 2]);
  check(
    at,
    `links: a file: link (#L3,2) to the open README.md moves its editor to line 3, column 2 (${JSON.stringify(at ?? (await inPage(readmeSelection)))})`,
  );
}
