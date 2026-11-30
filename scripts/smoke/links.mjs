// Links from the app's own UI reach main's link opener (D167): a toast's link,
// the kind main raises, and a link in an HTML preview, which leaves through
// the window's open handler. The fixture runs with DASH_LINKS_DRY_RUN=1, so an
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

/** The task open in the app: its id and folder, or null. */
async function activeTask() {
  const { selectActiveTask, useProjects } = await import('/state/projects/index.ts');
  const task = selectActiveTask(useProjects.getState());
  return task ? { id: task.id, path: task.path } : null;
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
    if (!check(task, 'links: a task is open for the preview checks')) return;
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
  } finally {
    if (page) rmSync(page, { force: true });
    await inPage(async (links) => {
      const { useSettings } = await import('/state/settings/index.ts');
      useSettings.getState().setLinks(links);
    }, before);
  }
}
