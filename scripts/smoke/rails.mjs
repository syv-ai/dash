// The three rails (the left sidebar's, the task sidebar's, the expanded list
// column's), on the fixture's first task: a toggle crosses to the rail with
// its content held at its open width (`HeldFrame`), a click on the rail (the
// left sidebar has none: ⌘B) opens it at the width it had, and a drag on its
// handle shuts it and opens it again, by DOM pointer events; and the left
// sidebar through the project overview. cdp.mjs calls this once the wheel
// checks are done.

import { closeEditor } from './nav.mjs';

/** In the page: the helpers the checks below run with. */
const PAGE_HELPERS = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const until = async (ok) => {
    for (let i = 0; i < 40 && !ok(); i++) await wait(100);
    return ok();
  };
  const RAIL_PX = 56;
  const panel = (id) => document.getElementById(id);
  const width = (id) => Math.round(panel(id)?.getBoundingClientRect().width ?? -1);
  const railed = (id) => Math.abs(width(id) - RAIL_PX) <= 1;
  const height = (id) => Math.round(panel(id)?.getBoundingClientRect().height ?? -1);
  const drawerShut = () => height('task-terminal') < 60;
  // The panel's own HeldFrame: the first in it (the list column's sits
  // further in the task sidebar's).
  const heldWidth = (id) => {
    const style = panel(id)?.querySelector('[data-slot="held-frame"]')?.getAttribute('style') ?? '';
    const m = /--held-width:\\s*(\\d+)px/.exec(style);
    return m ? Number(m[1]) : null;
  };
  // Every width the content is held at until the panel settles, and whether it
  // came to rest after.
  const holdsWhile = async (id, start) => {
    const seen = new Set();
    start();
    for (let t = performance.now(); performance.now() - t < 1800; ) {
      await frame();
      const h = heldWidth(id);
      if (h !== null) seen.add(h);
    }
    return { widths: [...seen], rested: await atRest() };
  };
  const o = { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: 'mouse', isPrimary: true, pointerId: 1, view: window };
  // A person's cursor passing over the window sends the same pointer (id 1)
  // with no button held, and a handle ends its drag on it:
  // their pointer events stay out of the window while the scripted drag runs.
  const PERSON = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
  const shutOut = (e) => e.isTrusted && e.stopImmediatePropagation();
  // A drag on the panel's handle by dx (px), in steps a frame apart.
  const drag = async (id, dx) => {
    for (const type of PERSON) window.addEventListener(type, shutOut, true);
    try {
      await dragSteps(id, dx);
    } finally {
      for (const type of PERSON) window.removeEventListener(type, shutOut, true);
    }
  };
  const handleOf = (id) => {
    const p = panel(id);
    return p.nextElementSibling?.matches('[data-separator]') ? p.nextElementSibling : p.previousElementSibling;
  };
  const doubleClickHandle = async (id) => {
    const sep = handleOf(id);
    const r = sep.getBoundingClientRect();
    sep.dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }),
    );
    await wait(1500);
  };
  const dragSteps = async (id, dx) => {
    const sep = handleOf(id);
    const r = sep.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const at = (cx) => document.elementFromPoint(cx, y) ?? document;
    sep.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1, clientX: x, clientY: y }));
    for (let i = 1; i <= 12; i++) {
      await wait(16);
      const cx = x + (dx * i) / 12;
      at(cx).dispatchEvent(new PointerEvent('pointermove', { ...o, buttons: 1, clientX: cx, clientY: y }));
    }
    await wait(16);
    at(x + dx).dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0, clientX: x + dx, clientY: y }));
    await wait(1500);
  };
  // The left sidebar's width in every frame while \`go\` runs and settles.
  const frames = async (go) => {
    const seen = new Set();
    go();
    for (let t = performance.now(); performance.now() - t < 1500; ) {
      await frame();
      seen.add(width('sidebar'));
    }
    return [...seen];
  };
  const toggleLeft = () =>
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'b', code: 'KeyB', metaKey: true }));
  // Whether every column comes to rest within the limit, however slow the machine:
  // the planned motion over, no content held (a rail shows once its hold ends),
  // and no transition left, as one that began on a late frame outlasts both.
  const atRest = async () => {
    const { useLayout } = window.__dashSmoke;
    const moving = () =>
      useLayout.getState().motionPhase !== null ||
      document.querySelector('[data-animating], [data-slot="held-frame"][style*="--held-width"]') !== null ||
      [...document.querySelectorAll('[data-slot="columns"], [data-panel]')].some((el) => el.getAnimations().length > 0);
    for (let t = performance.now(); moving() && performance.now() - t < 15_000; ) await frame();
    return !moving();
  };
  const clickOn = (selector) => () => document.querySelector(selector)?.click();
`;

/** Each rail: its panel's id, which way its handle opens it, how a toggle
 *  shuts it, and how its rail's click (`by`; the left sidebar's ⌘B) opens it. */
const RAILS = [
  { name: 'left sidebar', id: 'sidebar', out: 1, shut: 'toggleLeft', open: 'toggleLeft', by: '⌘B' },
  {
    name: 'task sidebar',
    id: 'changes',
    out: -1,
    shut: `clickOn('[aria-label="Hide task sidebar"]')`,
    open: `clickOn('#changes [aria-label="Show task sidebar"]')`,
    by: 'a click on the rail',
  },
  {
    name: 'list column',
    id: 'list',
    out: -1,
    shut: `clickOn('#changes #main [aria-label="Hide task sidebar"]')`,
    open: `clickOn('#list [aria-label="Show task sidebar"]')`,
    by: 'a click on the rail',
  },
];

export async function railChecks(ctx) {
  const { send, inPage, until, check, navigate } = ctx;
  const run = (body) => inPage(`async () => { ${PAGE_HELPERS} ${body} }`);

  const openFile = async () =>
    check(
      // Through the store, so no row is left selected for the shots after.
      await run(`
        const { selectActiveTask, useEditors, useProjects } = window.__dashSmoke;
        const cwd = selectActiveTask(useProjects.getState())?.path;
        if (cwd) useEditors.getState().open({ cwd, filePath: 'README.md' });
        return await until(() => panel('list') && width('list') > RAIL_PX);
      `),
      'rails: opening a file splits the task sidebar into the list and the editor',
    );

  // Checked, not put right: a sidebar on its rail here was folded by the app
  // or the group before.
  const start = await run(`
    const { selectActiveTask, useEditors, useProjects } = window.__dashSmoke;
    const task = selectActiveTask(useProjects.getState());
    const editor = task && useEditors.getState().byCwd[task.path];
    return { task: task?.id ?? null, editor: !!editor && !editor.hidden, sidebar: width('sidebar'), changes: width('changes') };
  `);
  if (
    !check(
      start.task !== null && !start.editor && start.sidebar > 56 + 100 && start.changes > 56 + 100,
      `rails: the group starts on a task, narrow, both sidebars open (${JSON.stringify(start)})`,
    )
  )
    return;
  // What these checks change in storage besides the panels: the sidebars'
  // stored widths, and the terminal drawer's saved layout, which the panel
  // library reads as it mounts.
  const STORED = [
    'dash:editor-has-room',
    'dash:inspector-widths',
    'dash:sidebar-width',
    'react-resizable-panels:task-terminal',
  ];
  const stored = await run(
    `return Object.fromEntries(${JSON.stringify(STORED)}.map((k) => [k, localStorage.getItem(k)]));`,
  );
  // The task the walk is on: the checks through the overview leave it.
  const onTask = await run(`
    const { activeProjectId: projectId, activeTaskId: taskId } = window.__dashSmoke.useProjects.getState();
    return { projectId, taskId };
  `);
  try {
    for (const rail of RAILS) await checkRail(rail);
    await foldedOnDivider();
    await openedFromDividerEdge();
    await throughOverview();
    await widthThroughOverview();
    await leftWhileClosing();
    await expandedThroughOverview();
    await foldedByWidthThroughOverview();
    await launchedOnRails();
    const landed = await run(`return window.__dashSmoke.useProjects.getState().activeTaskId;`);
    check(
      landed === onTask.taskId,
      `rails (overview): the checks through the overview end on the task they started on (${onTask.taskId}, then ${landed})`,
    );
  } finally {
    await send('Emulation.clearDeviceMetricsOverride');
    // A check that threw on the overview it went to: back on the task. Another
    // task is the app's doing, and the layout each check's own to put back:
    // the guard around the group judges both.
    await run(`
      const { useProjects } = window.__dashSmoke;
      if (!useProjects.getState().activeTaskId) {
        useProjects.getState().selectTask(${JSON.stringify(onTask.projectId)}, ${JSON.stringify(onTask.taskId)});
        await wait(1500);
      }
    `);
    await run(`
      for (const [k, v] of Object.entries(${JSON.stringify(stored)})) {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      }
    `);
  }

  async function checkRail(rail) {
    // The list column is there while the editor shows beside it (expanded,
    // which folds the left sidebar): last, the other two checked narrow.
    if (rail.id === 'list' && !(await openFile())) return;
    const seen = await run(`
      const id = ${JSON.stringify(rail.id)};
      if (!panel(id)) return { panel: false };
      await wait(800);
      const open = width(id);
      const shutHolds = await holdsWhile(id, ${rail.shut});
      const shut = railed(id);
      const openHolds = await holdsWhile(id, ${rail.open});
      const back = width(id);
      await drag(id, ${-rail.out} * (back + 40));
      const dragShut = width(id);
      await drag(id, ${rail.out} * 300);
      const dragOpen = width(id);
      // Back to the width it had, so the shots after see the layout the walk had.
      await drag(id, ${rail.out} * (open - dragOpen));
      const end = width(id);
      return { panel: true, open, shutHolds, shut, openHolds, back, dragShut, dragOpen, end };
    `);
    if (rail.id === 'list') await closeEditor(ctx);
    const said = JSON.stringify(seen);
    if (!check(seen.panel, `rails (${rail.name}): its panel is there (${said})`)) return;
    check(
      seen.shut &&
        seen.shutHolds.rested &&
        seen.shutHolds.widths.some((w) => Math.abs(w - seen.open) <= 1),
      `rails (${rail.name}): toggling crosses the rail with the held frame (${said})`,
    );
    check(
      seen.openHolds.rested && Math.abs(seen.back - seen.open) <= 2,
      `rails (${rail.name}): ${rail.by} opens the panel at its last width (${said})`,
    );
    check(
      Math.abs(seen.dragShut - 56) <= 1 && seen.dragOpen > 56 + 100,
      `rails (${rail.name}): a drag shuts the panel, and a drag from the rail opens the panel (${said})`,
    );
    check(
      Math.abs(seen.end - seen.open) <= 2,
      `rails (${rail.name}): a drag takes the panel back to its width (${said})`,
    );
  }

  /**
   * The task left the moment its editor starts closing, before the panels
   * ease: the left sidebar the expand took is back on the overview, at its
   * width, and on the task opened again, which is narrow at its width, its
   * editor closed.
   */
  async function leftWhileClosing() {
    const before = await run(`return { sidebar: width('sidebar'), changes: width('changes') };`);
    if (!(await openFile())) return;
    const seen = await run(`
      const { layout, selectActiveTask, useEditors, useLayout, useProjects } = window.__dashSmoke;
      const task = selectActiveTask(useProjects.getState());
      const { activeProjectId } = useProjects.getState();
      await wait(1500);
      const lent = railed('sidebar');
      // Right after the write that starts the motion: a frame later may be its ease.
      const phase = await new Promise((resolve) => {
        const off = useLayout.subscribe(() => {
          off();
          queueMicrotask(() => resolve(useLayout.getState().motionPhase));
        });
        layout.actions.closeEditor(task.path);
        setTimeout(() => resolve(null), 4000);
      });
      useProjects.getState().setActiveTask(null);
      await wait(1500);
      const overview = width('sidebar');
      useProjects.getState().selectTask(activeProjectId, task.id);
      await wait(1500);
      const editorClosed = !useEditors.getState().byCwd[task.path];
      return { lent, phase, overview, onTask: width('sidebar'), changes: width('changes'), editorClosed };
    `);
    const said = JSON.stringify({ before, ...seen });
    check(
      seen.lent &&
        seen.phase === 'held' &&
        Math.abs(seen.overview - before.sidebar) <= 2 &&
        Math.abs(seen.onTask - before.sidebar) <= 2,
      `rails (overview): leaving a task as its editor starts to close gives back the left sidebar (${said})`,
    );
    check(
      seen.editorClosed && Math.abs(seen.changes - before.changes) <= 2,
      `rails (overview): leaving a task as its editor starts to close closes the editor and leaves the task sidebar narrow at its width (${said})`,
    );
  }

  /**
   * The list column's divider sets its remembered fold: a drag to the rail
   * folds it, a double click opens it at the default width and unfolds it.
   */
  async function foldedOnDivider() {
    if (!(await openFile())) return;
    const seen = await run(`
      const { useListFold } = window.__dashSmoke;
      const state = () => ({
        list: width('list'),
        folded: useListFold.getState().listFolded,
        stored: localStorage.getItem('dash:editor-tree-collapsed'),
      });
      await wait(1500);
      await drag('list', width('list') + 40);
      const dragged = state();
      const sep = panel('list').previousElementSibling;
      const r = sep.getBoundingClientRect();
      const at = { ...o, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      sep.dispatchEvent(new MouseEvent('dblclick', { ...at, detail: 2 }));
      await wait(1500);
      return { dragged, doubled: state(), split: width('changes') };
    `);
    const said = JSON.stringify(seen);
    check(
      Math.abs(seen.dragged.list - 56) <= 1 && seen.dragged.folded && seen.dragged.stored === '1',
      `rails (list column): dragged to its rail, it is remembered folded (${said})`,
    );
    check(
      Math.abs(seen.doubled.list - seen.split * 0.3) <= 5 &&
        !seen.doubled.folded &&
        seen.doubled.stored === '0',
      `rails (list column): a double click on its divider opens it at the default width, remembered open (${said})`,
    );
  }

  /**
   * A drag from beside the list column's divider opens a column folded since
   * before its task opened. The library takes a press a little outside the
   * divider's own box, and drops the drag as the column first shows and its
   * tabs are measured: the press has to be seen there, by trusted input, as
   * the page's own events are handled before the divider reads as held.
   */
  async function openedFromDividerEdge() {
    if (!(await openFile())) return;
    // Wide enough that the column still opens once its tabs' least width is known.
    const { zoom } = (await send('Page.getLayoutMetrics')).cssVisualViewport;
    await send('Emulation.setDeviceMetricsOverride', {
      width: Math.ceil(2000 * zoom),
      height: 900,
      deviceScaleFactor: 0,
      mobile: false,
    });
    const from = await run(`
      const { useListFold, useProjects } = window.__dashSmoke;
      const { activeProjectId, activeTaskId } = useProjects.getState();
      useListFold.getState().setListFolded(true);
      await wait(1500);
      useProjects.getState().setActiveTask(null);
      await wait(1500);
      useProjects.getState().selectTask(activeProjectId, activeTaskId);
      await until(() => panel('list'));
      await wait(1500);
      const r = panel('list').previousElementSibling.getBoundingClientRect();
      return { x: r.left + r.width / 2 + 4, y: r.top + r.height / 2, list: width('list'), split: width('changes') };
    `);
    const mouse = (type, x, buttons) =>
      send('Input.dispatchMouseEvent', {
        type,
        x,
        y: from.y,
        button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
        buttons,
        clickCount: type === 'mouseMoved' ? 0 : 1,
      });
    await mouse('mouseMoved', from.x, 0);
    await mouse('mousePressed', from.x, 1);
    const held = await run(
      `return panel('list').previousElementSibling.dataset.separator === 'active';`,
    );
    for (let i = 1; i <= 12; i++) {
      await mouse('mouseMoved', from.x - 25 * i, 1);
      await run('await frame();');
    }
    await mouse('mouseReleased', from.x - 300, 0);
    const seen = await run(`
      await wait(1500);
      return { list: width('list'), folded: window.__dashSmoke.useListFold.getState().listFolded };
    `);
    await send('Emulation.clearDeviceMetricsOverride');
    // Open whatever happened, for the checks after.
    await run(`window.__dashSmoke.useListFold.getState().setListFolded(false); await wait(1500);`);
    const said = JSON.stringify({ from, held, ...seen });
    check(
      Math.abs(from.list - 56) <= 1 && held,
      `rails (list column): a press 4px beside its divider takes hold of it, folded as its task opens (${said})`,
    );
    check(
      seen.list > 56 + 100 && !seen.folded,
      `rails (list column): a drag from there opens it, remembered open (${said})`,
    );
  }

  /**
   * A task that opens with its editor shown, from the overview where the
   * person opened and widened the left sidebar: it stays at that width in every
   * frame, the task sidebar stays at the width it landed at, and its stored narrow
   * width is kept; closing its editor gives that width back.
   */
  async function expandedThroughOverview() {
    const before = await run(`return { sidebar: width('sidebar'), changes: width('changes') };`);
    if (!(await openFile())) return;
    const seen = await run(`
      const { selectActiveTask, useProjects } = window.__dashSmoke;
      const task = selectActiveTask(useProjects.getState());
      const { activeProjectId } = useProjects.getState();
      const storedNarrow = () =>
        JSON.parse(localStorage.getItem('dash:inspector-widths') ?? '{}').narrow;
      await wait(1500);
      useProjects.getState().setActiveTask(null);
      await wait(1500);
      if (railed('sidebar')) toggleLeft();
      await wait(1500);
      // Wider than the task's own layout keeps it.
      await drag('sidebar', 60);
      const overview = width('sidebar');
      const narrowBefore = storedNarrow();
      const sidebar = new Set();
      const changes = new Set();
      useProjects.getState().selectTask(activeProjectId, task.id);
      for (let t = performance.now(); performance.now() - t < 1500; ) {
        await frame();
        sidebar.add(width('sidebar'));
        if (panel('changes')) changes.add(width('changes'));
      }
      return { overview, narrowBefore, narrowAfter: storedNarrow(), sidebar: [...sidebar], changes: [...changes] };
    `);
    await closeEditor(ctx);
    // Back at the narrow width. The left sidebar goes back by the width this
    // check gave it.
    const after = await run(`
      await drag('sidebar', ${before.sidebar} - width('sidebar'));
      return {
        sidebar: width('sidebar'),
        changes: width('changes'),
        narrow: JSON.parse(localStorage.getItem('dash:inspector-widths') ?? '{}').narrow,
      };
    `);
    const said = JSON.stringify({ before, ...seen, after });
    check(
      seen.sidebar.length > 0 && seen.sidebar.every((w) => Math.abs(w - seen.overview) <= 2),
      `rails (overview): the left sidebar widened on the overview keeps its width on a task that opens expanded (${said})`,
    );
    check(
      seen.changes.length > 0 && seen.changes.every((w) => Math.abs(w - seen.changes[0]) <= 2),
      `rails (overview): a task that opens expanded stays at the width it landed at (${said})`,
    );
    check(
      seen.narrowAfter === seen.narrowBefore,
      `rails (overview): a task that opens expanded keeps the task sidebar's narrow width (${said})`,
    );
    check(
      Math.abs(after.changes - before.changes) <= 2 && after.narrow === seen.narrowBefore,
      `rails (overview): closing the editor of a task that opened expanded gives back its narrow width (${said})`,
    );
    check(
      Math.abs(after.sidebar - before.sidebar) <= 2 &&
        Math.abs(after.changes - before.changes) <= 2,
      `rails (overview): the expanded task's check leaves both sidebars at the widths it found (${said})`,
    );
  }

  /**
   * The sidebars a narrow window put on their rails are the width's through
   * the project overview: widened there, the window gives back the left
   * sidebar, and the task sidebar at the width it had once the task opens.
   */
  async function foldedByWidthThroughOverview() {
    const before = await run(`return { sidebar: width('sidebar'), changes: width('changes') };`);
    const { zoom } = (await send('Page.getLayoutMetrics')).cssVisualViewport;
    // Too narrow for either sidebar open (`narrowWindow`).
    const narrow = () =>
      send('Emulation.setDeviceMetricsOverride', {
        width: Math.ceil(500 * zoom),
        height: 900,
        deviceScaleFactor: 0,
        mobile: false,
      });
    await narrow();
    const folded = await run(`await wait(1500); return railed('sidebar') && railed('changes');`);
    const { projectId, taskId } = await run(`
      const { useProjects } = window.__dashSmoke;
      const { activeProjectId: projectId, activeTaskId: taskId } = useProjects.getState();
      useProjects.getState().setActiveTask(null);
      await wait(1500);
      return { projectId, taskId };
    `);
    await send('Emulation.clearDeviceMetricsOverride');
    const seen = await run(`
      await wait(1500);
      const widened = width('sidebar');
      window.__dashSmoke.useProjects.getState().selectTask(${JSON.stringify(projectId)}, ${JSON.stringify(taskId)});
      await wait(1500);
      return { widened, onTask: width('sidebar'), changes: width('changes') };
    `);
    const said = JSON.stringify({ folded, before, ...seen });
    check(
      folded,
      `rails (overview): a narrow window puts the left sidebar and the task sidebar on their rails (${said})`,
    );
    check(
      Math.abs(seen.widened - before.sidebar) <= 2 && Math.abs(seen.onTask - before.sidebar) <= 2,
      `rails (overview): widened on the overview, the window gives back the left sidebar it took, at its width (${said})`,
    );
    check(
      Math.abs(seen.changes - before.changes) <= 2,
      `rails (overview): the task sidebar the window took is back at its width on the task opened from the overview (${said})`,
    );
  }

  /**
   * The left sidebar's one width: dragged on the task, the overview shows it,
   * and dragged there, the task does, in every frame; dragged onto its rail on
   * the task, ⌘B on the overview opens it at the width it had.
   */
  async function widthThroughOverview() {
    const seen = await run(`
      const { useProjects } = window.__dashSmoke;
      const { activeProjectId, activeTaskId } = useProjects.getState();
      const toOverview = () => useProjects.getState().setActiveTask(null);
      const toTask = () => useProjects.getState().selectTask(activeProjectId, activeTaskId);
      const before = width('sidebar');
      await drag('sidebar', 60);
      const onTask = width('sidebar');
      const overview = await frames(toOverview);
      await drag('sidebar', -30);
      const onOverview = width('sidebar');
      const task = await frames(toTask);
      await drag('sidebar', -onOverview);
      const shut = railed('sidebar');
      const kept = () => localStorage.getItem('dash:sidebar-width');
      const keptShut = kept();
      const shutOverview = await frames(toOverview);
      toggleLeft();
      const rested = await atRest();
      const reopened = width('sidebar');
      const keptReopened = kept();
      await frames(toTask);
      await drag('sidebar', before - width('sidebar'));
      return { before, onTask, overview, onOverview, task, shut, shutOverview, rested, reopened, keptShut, keptReopened, after: width('sidebar') };
    `);
    const said = JSON.stringify(seen);
    const all = (ws, at) => ws.length > 0 && ws.every((w) => Math.abs(w - at) <= 2);
    check(
      seen.onTask > seen.before + 30 && all(seen.overview, seen.onTask),
      `rails (overview): the left sidebar dragged on the task has that width on the overview (${said})`,
    );
    check(
      seen.onOverview < seen.onTask - 10 && all(seen.task, seen.onOverview),
      `rails (overview): the left sidebar dragged on the overview has that width on the task (${said})`,
    );
    check(
      seen.shut &&
        all(seen.shutOverview, 56) &&
        seen.rested &&
        Math.abs(seen.reopened - seen.onOverview) <= 2,
      `rails (overview): the left sidebar dragged onto its rail on the task opens on the overview at the width it had (${said})`,
    );
    check(
      seen.keptShut !== null && seen.keptReopened === seen.keptShut,
      `rails (overview): opening the left sidebar at its width leaves the kept width as it was (${said})`,
    );
    check(
      Math.abs(seen.after - seen.before) <= 2,
      `rails (overview): the width check leaves the left sidebar at the width it found (${said})`,
    );
  }

  /**
   * Launched with both sidebars on their rails and the terminal drawer shut:
   * each stays so, with a saved layout or none, and once opened a double-click
   * on its handle gives it its default size: the panel library resets a panel
   * to the default size it mounted with.
   */
  async function launchedOnRails() {
    const relaunch = async (before = '') => {
      await run(`
        const { layout } = window.__dashSmoke;
        if (!drawerShut()) layout.actions.toggleShellDrawer();
        await wait(1500);
        if (!railed('changes')) layout.actions.toggleInspector();
        await wait(1500);
        if (!railed('sidebar')) toggleLeft();
        await wait(1500);
        ${before}
      `);
      await navigate('/');
      await until(() => !!document.getElementById('changes'));
      return run(
        `await wait(1500); return { sidebar: railed('sidebar'), changes: railed('changes') };`,
      );
    };
    const open = `
      const { layout } = window.__dashSmoke;
      toggleLeft();
      await wait(1500);
      layout.actions.showInspectorNarrow({ terminal: false });
      await wait(1500);
      const shut = drawerShut();
      layout.actions.toggleShellDrawer();
      await wait(1500);
    `;
    const before = await run(`
      return { sidebar: width('sidebar'), changes: width('changes'), drawerShut: drawerShut() };
    `);
    const launched = await relaunch();
    const seen = await run(`
      ${open}
      const reset = async (id, dx) => {
        const opened = width(id);
        await drag(id, dx);
        const dragged = width(id);
        await doubleClickHandle(id);
        return { opened, dragged, reset: width(id) };
      };
      // Of the split's height, which grows when the limits above it lose their
      // placeholders, at a moment of its own.
      const split = () => {
        const [drawer, of] = [height('task-terminal'), Math.round(panel('task-terminal').parentElement.getBoundingClientRect().height)];
        return { drawer, of, pct: (100 * drawer) / of };
      };
      const drawer = { launchedShut: shut, rested: await atRest(), opened: split() };
      await doubleClickHandle('task-terminal');
      drawer.reset = split();
      const sidebar = await reset('sidebar', 60);
      const changes = await reset('changes', -60);
      await drag('sidebar', ${before.sidebar} - width('sidebar'));
      await drag('changes', width('changes') - ${before.changes});
      return { sidebar, changes, drawer };
    `);
    const said = JSON.stringify({ launched, ...seen });
    for (const [name, id] of [
      ['left', 'sidebar'],
      ['task', 'changes'],
    ]) {
      check(
        launched[id] && seen[id].dragged > seen[id].opened + 30,
        `rails (launch): launched on its rail, the ${name} sidebar opens and drags wider (${said})`,
      );
      check(
        seen[id].reset > 56 + 100 && seen[id].reset < seen[id].dragged - 10,
        `rails (launch): a double-click on its handle then puts the ${name} sidebar at its default width, not on its rail (${said})`,
      );
    }
    check(
      seen.drawer.launchedShut &&
        seen.drawer.rested &&
        seen.drawer.reset.drawer > 100 &&
        Math.abs(seen.drawer.opened.pct - seen.drawer.reset.pct) <= 0.5,
      `rails (launch): launched shut, the terminal drawer opens at its default height, and a double-click on its handle leaves it there (${said})`,
    );

    // As a set of panels first shown has none.
    const unsaved = await relaunch(`
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('react-resizable-panels:')) localStorage.removeItem(key);
      }
    `);
    const drawer = await run(`${open} return shut;`);
    check(
      unsaved.sidebar && unsaved.changes && drawer,
      `rails (launch): with no saved layout both sidebars stay on their rails and the terminal drawer shut (${JSON.stringify({ ...unsaved, drawer })})`,
    );

    // The drawer has had no height since the launch, behind the rail, and its
    // kept share is of a lower window: more than a shut drawer's height here.
    await relaunch();
    const { zoom } = (await send('Page.getLayoutMetrics')).cssVisualViewport;
    const page = await run(`return { width: innerWidth, height: innerHeight };`);
    await send('Emulation.setDeviceMetricsOverride', {
      width: Math.ceil(page.width * zoom),
      height: Math.ceil(page.height * 1.5 * zoom),
      deviceScaleFactor: 0,
      mobile: false,
    });
    const terminal = await run(`
      const { layout } = window.__dashSmoke;
      toggleLeft();
      await wait(1500);
      clickOn('#changes [aria-label="Terminal"]')();
      await wait(1500);
      const seen = { railed: railed('changes'), drawer: height('task-terminal') };
      if (${before.drawerShut} !== drawerShut()) layout.actions.toggleShellDrawer();
      await wait(1500);
      return seen;
    `);
    check(
      !terminal.railed && terminal.drawer > 100,
      `rails (launch): in a window taller since, the rail's Terminal shows the sidebar with its drawer open (${JSON.stringify(terminal)})`,
    );
    await send('Emulation.clearDeviceMetricsOverride');
  }

  /**
   * The left sidebar through the project overview: navigation never moves it.
   * Lent to an expand, it stays on its rail on the overview and on the task
   * (narrow) opened from it; opened there by ⌘B, it stays open on the task.
   * Every frame is read, so an open-then-fold one fails too.
   */
  async function throughOverview() {
    if (!(await openFile())) return;
    const seen = await run(`
      const { selectActiveTask, useEditors, useLayout, useProjects } = window.__dashSmoke;
      const task = selectActiveTask(useProjects.getState());
      const { activeProjectId } = useProjects.getState();
      // The expand's own fold of the left sidebar is over before the watch starts.
      await wait(1500);
      // Every time the left sidebar goes to its rail or off it while
      // navigating: a navigation does neither.
      const reacted = [];
      const unsubscribe = useLayout.subscribe(({ shown }, { shown: prev }) => {
        if (shown.leftRailed !== prev.leftRailed) reacted.push(shown.leftRailed);
      });
      const toOverview = () => useProjects.getState().setActiveTask(null);
      const toTask = () => useProjects.getState().selectTask(activeProjectId, task.id);
      const lent = railed('sidebar');
      const lentOverview = await frames(toOverview);
      useEditors.getState().hide(task.path);
      const lentTask = await frames(toTask);
      const lentChanges = width('changes');
      await frames(toOverview);
      const lentReacted = reacted.splice(0);
      toggleLeft();
      const rested = await atRest();
      // The person's own toggle does set it: what shows the trace is live.
      const toggleReacted = reacted.splice(0);
      const openedOverview = width('sidebar');
      const openedTask = await frames(toTask);
      const openedChanges = width('changes');
      unsubscribe();
      return { lent, lentOverview, lentTask, lentChanges, rested, openedOverview, openedTask, openedChanges, lentReacted, openedReacted: reacted, toggleReacted };
    `);
    // Hidden on the overview, the editor is open still; the left sidebar is
    // open again by the check's own ⌘B.
    await closeEditor(ctx);
    const said = JSON.stringify(seen);
    const railedAll = (ws) => ws.length > 0 && ws.every((w) => Math.abs(w - 56) <= 1);
    const openAll = (ws) => ws.length > 0 && ws.every((w) => w > 56 + 100);
    check(seen.lent, `rails (overview): an expand lends the left sidebar (${said})`);
    check(
      railedAll(seen.lentOverview) && railedAll(seen.lentTask),
      `rails (overview): the lent left sidebar stays on its rail on the overview and the task opened from it (${said})`,
    );
    check(
      seen.rested && seen.openedOverview > 56 + 100 && openAll(seen.openedTask),
      `rails (overview): the left sidebar opened on the overview stays open on the task opened from it (${said})`,
    );
    check(
      seen.openedTask.every((w) => Math.abs(w - seen.openedOverview) <= 2),
      `rails (overview): the left sidebar keeps its width on the task opened from the overview (${said})`,
    );
    check(
      Math.abs(seen.openedChanges - seen.lentChanges) <= 2,
      `rails (overview): the left sidebar opened on the overview takes its room from the centre, not the task sidebar (${said})`,
    );
    check(
      seen.toggleReacted.join() === 'false' &&
        seen.lentReacted.length === 0 &&
        seen.openedReacted.length === 0,
      `rails (overview): navigating sets nothing through the left sidebar's own collapse and expand (${said})`,
    );
  }
}
