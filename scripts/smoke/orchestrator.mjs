// Dash's orchestrator, in the app and through the control API. In the app: its
// row sits at the app sidebar's foot, below the project tree and above the icon
// buttons (on the rail, its orb above them); a click from a project's overview
// selects it with its own project and shows its header, with no project crumb,
// and its terminal; its More menu offers no Archive or Delete, Task settings
// offers Yolo, Settings → Claude shows the command its session runs, and its
// Memories shows its memory pane; it is in neither the
// project tree, the Tasks list nor the palette's tasks; a reload keeps it
// selected; a project jump from it selects that project's own task, and Open
// orchestrator selects it again; on the rail its item carries its initials;
// its setting off takes the row away and deselects it. Through the
// control API, as its session's dashctl calls it: it lists every fixture project
// and their tasks and names any of them by --project, while a fixture task with
// Dash access (the third) still lists only its own. Each call carries the task's
// token, minted by main's own tokens module from the fixture's secret. cdp.mjs calls these with
// --fresh, which knows the fixture's plan; without one the control checks say so.
// The app checks leave the first listed task selected.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { listedTasks, select } from './nav.mjs';
import { openTaskSettings } from './taskSettings.mjs';

/** Main's own modules, as the fixture compiled them (after this module loads). */
const { requireMain } = createRequire(import.meta.url)('../instance/mainModules.cjs');
const orchestratorIds = () => requireMain('../shared/orchestrator.js');

/** A request to the fixture's control API as task `taskId`, its token minted as Dash mints it. */
function requestAs(userData, taskId, endpoint, init) {
  const { initTokens, tokenFor } = requireMain('control/tokens.js');
  const { controlPaths } = requireMain('control/paths.js');
  const { callerString } = requireMain('utils/callers.js');
  initTokens(userData);
  const caller = { kind: 'task', taskId };
  const port = readFileSync(controlPaths(userData).port, 'utf8').trim();
  return fetch(`http://127.0.0.1:${port}${endpoint}`, {
    method: 'POST',
    ...init,
    headers: {
      ...init.headers,
      'x-dash-caller': callerString(caller),
      authorization: `Bearer ${tokenFor(caller)}`,
    },
  });
}

/** A capability called as task `taskId`: `{ status, result }`. */
async function callAs(userData, taskId, name, input = {}) {
  const res = await requestAs(userData, taskId, '/v1/call', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, input }),
  });
  return { status: res.status, result: (await res.json()).result };
}

/** A dashctl command line run as task `taskId` in `cwd`: `{ status, text }`. */
async function dashctlAs(userData, taskId, cwd, argv) {
  const form = new URLSearchParams([['cwd', cwd], ...argv.map((arg) => ['argv', arg])]);
  const res = await requestAs(userData, taskId, '/v1/cli', {
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  return { status: res.status, text: await res.text() };
}

const sorted = (values) => [...values].sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The control-API half of the orchestrator group. */
export async function orchestratorControlChecks({ check, plan }) {
  if (!plan) {
    console.log('      (the orchestrator control checks need --fresh: no fixture plan here)');
    return;
  }
  const { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } = orchestratorIds();
  const projectIds = plan.projects.map((p) => p.id);
  const taskIds = plan.tasks.map((t) => t.id);

  const projects = await callAs(plan.userData, ORCHESTRATOR_TASK_ID, 'projects.list');
  const listed = projects.result?.map?.((p) => p.id) ?? [];
  check(
    projects.status === 200 && same(sorted(listed), sorted(projectIds)),
    `the orchestrator lists every fixture project and not its own (${projects.status}: ${listed})`,
  );
  check(!listed.includes(ORCHESTRATOR_PROJECT_ID), "the orchestrator's project is in no list");

  const tasks = await callAs(plan.userData, ORCHESTRATOR_TASK_ID, 'tasks.list');
  const seen = tasks.result?.map?.((t) => t.id) ?? [];
  check(
    tasks.status === 200 && same(sorted(seen), sorted(taskIds)),
    `the orchestrator lists every fixture project's tasks (${tasks.status}: ${seen})`,
  );

  // dashctl's --project, by name, from the orchestrator's own folder.
  const [, second] = plan.projects;
  const byName = await dashctlAs(plan.userData, ORCHESTRATOR_TASK_ID, plan.orchestrator.path, [
    'tasks',
    'list',
    '--project',
    second.name,
  ]);
  const named = byName.status === 200 ? JSON.parse(byName.text).map((t) => t.id) : [];
  const secondTasks = plan.tasks.filter((t) => t.projectId === second.id).map((t) => t.id);
  check(
    same(named, secondTasks),
    `the orchestrator's dashctl names any project by --project (${byName.status}: ${named.length ? named : byName.text})`,
  );

  const own = plan.tasks.find((t) => t.dashAccess);
  const ownTasks = await callAs(plan.userData, own.id, 'tasks.list');
  const ownSeen = ownTasks.result?.map?.((t) => t.id) ?? [];
  check(
    ownTasks.status === 200 && same(ownSeen, [own.id]),
    `a fixture task with Dash access lists only itself (${ownTasks.status}: ${ownSeen})`,
  );
  const reach = await callAs(plan.userData, own.id, 'tasks.get', { taskId: ORCHESTRATOR_TASK_ID });
  check(reach.status === 404, `a fixture task can't see the orchestrator (${reach.status})`);
}

/** Where the orchestrator's row and the sidebar's foot are, expanded (`row`),
 *  on the rail (`rail`) or whichever the sidebar shows (`either`): null while
 *  it has none. */
const sidebarFoot = ({ until }, want) =>
  until((wanted) => {
    // Plain numbers: a DOMRect comes back over CDP as an empty object.
    const rect = (el) => {
      const r = el?.getBoundingClientRect();
      return r && { top: r.top, bottom: r.bottom };
    };
    const settings = rect(document.querySelector('[aria-label=Settings]'));
    if (wanted !== 'row') {
      const item = [...document.querySelectorAll('button[aria-label^="Orchestrator:"]')][0];
      if (item) {
        return {
          item: rect(item),
          settings,
          inScroller: !!item.closest('.overflow-y-auto'),
          caption: item.innerText.trim(),
          selected: item.getAttribute('aria-pressed') === 'true',
        };
      }
      if (wanted === 'rail') return null;
    }
    const label = [...document.querySelectorAll('[data-row-label]')].find(
      (b) => b.innerText.trim() === 'Orchestrator',
    );
    const row = label?.parentElement?.closest('[data-selected]');
    if (!row) return null;
    const tree = document.querySelector('[role=tree][aria-label=Projects]');
    return {
      row: rect(row),
      tree: rect(tree),
      settings,
      inTree: !!row.closest('[role=tree]'),
      selected: row.dataset.selected === 'true',
    };
  }, want);

/** The active task's header More menu: its items, and `pick` chosen, else the menu closed. */
const headerMenu = ({ inPage }, pick = null) =>
  inPage(async (pick) => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const row = document.querySelector('h1')?.closest('.titlebar-drag');
    const o = { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerType: 'mouse' };
    row
      ?.querySelector('button[aria-label=More]')
      ?.dispatchEvent(new PointerEvent('pointerdown', o));
    for (let i = 0; i < 20 && !document.querySelector('[role=menu]'); i++) await wait(100);
    const found = [...document.querySelectorAll('[role=menuitem]')];
    const items = found.map((i) => i.innerText.trim());
    const chosen = pick && found.find((i) => i.innerText.trim() === pick);
    if (chosen) chosen.click();
    else
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    for (let i = 0; i < 20 && document.querySelector('[role=menu]'); i++) await wait(100);
    return items;
  }, pick);

/** The open Task settings' permission modes, read from its picker's list; the dialog is closed after. */
const permissionModes = ({ inPage }) =>
  inPage(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const escape = () =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    const trigger = () => [...document.querySelectorAll('[aria-label="Permission mode"]')].at(-1);
    for (let i = 0; i < 20 && !trigger(); i++) await wait(100);
    const picker = trigger();
    if (!picker) return null;
    picker.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerType: 'mouse',
      }),
    );
    const list = () => document.getElementById(picker.getAttribute('aria-controls') ?? '');
    for (let i = 0; i < 20 && !list(); i++) await wait(100);
    const modes = [...(list()?.querySelectorAll('[data-radix-collection-item]') ?? [])].map((r) =>
      r.innerText.trim(),
    );
    // The list, then the dialog.
    escape();
    await wait(400);
    escape();
    for (let i = 0; i < 20 && document.querySelector('[role=dialog]'); i++) await wait(100);
    return modes;
  });

/** The orchestrator in the app. */
export async function orchestratorUiChecks(ctx) {
  const { check, inPage, until, navigate } = ctx;
  const { ORCHESTRATOR_TASK_ID: taskId, ORCHESTRATOR_PROJECT_ID: projectId } = orchestratorIds();
  const [firstTask] = (await listedTasks(ctx, 1)) ?? [];

  const foot = await sidebarFoot(ctx, 'row');
  check(foot, "orchestrator: its row is at the app sidebar's foot");
  if (foot) {
    check(
      !foot.inTree && foot.row.top >= foot.tree.bottom - 1,
      `orchestrator: the row is below the project tree, in none (row ${foot.row.top}, tree ends ${foot.tree.bottom})`,
    );
    check(
      foot.row.bottom <= foot.settings.top + 1,
      `orchestrator: the row is above the icon buttons (row ends ${foot.row.bottom}, Settings at ${foot.settings.top})`,
    );
  }

  const notListed = () =>
    inPage((id) => !document.querySelector(`[role=treeitem][data-key="t:${id}"]`), taskId);
  check(await notListed(), 'orchestrator: not in the project tree');
  await inPage(() => window.__dashSmoke.useSettings.getState().setSidebarView('tasks'));
  const tasksView = await until(() => !!document.querySelector('[role=tree][aria-label=Tasks]'));
  check(tasksView && (await notListed()), 'orchestrator: not in the Tasks list');
  await inPage(() => window.__dashSmoke.useSettings.getState().setSidebarView('projects'));

  await inPage(() => window.__dashSmoke.useUi.getState().openPalette('tasks'));
  const palette = await until((id) => {
    const items = [...document.querySelectorAll('[cmdk-item]')];
    return items.length > 0 && { listsIt: items.some((i) => i.dataset.value === id) };
  }, taskId);
  check(palette && !palette.listsIt, "orchestrator: not in the palette's tasks");
  await inPage(() => window.__dashSmoke.useUi.getState().closePalette());

  // From a project's overview, no task selected: a click must land on it and
  // its own project together, never the first project's crumb.
  await inPage(() => window.__dashSmoke.useProjects.getState().setActiveTask(null));
  // Its row's label is the row's button.
  await inPage(() =>
    [...document.querySelectorAll('[data-row-label]')]
      .find((b) => b.innerText.trim() === 'Orchestrator')
      ?.click(),
  );
  const opened = await until((id) => {
    const { useProjects } = window.__dashSmoke;
    const heading = document.querySelector('h1');
    const screen = document.querySelector('.xterm .xterm-screen');
    return (
      useProjects.getState().activeTaskId === id &&
      heading?.innerText.trim() === 'Orchestrator' &&
      screen?.clientHeight > 0 && {
        crumb: heading.previousElementSibling !== null,
        projectId: useProjects.getState().activeProjectId,
      }
    );
  }, taskId);
  check(opened, 'orchestrator: a click from a project overview shows its header and terminal');
  check(opened && !opened.crumb, 'orchestrator: its header names no project');
  check(
    opened?.projectId === projectId,
    `orchestrator: its own project is the active one (${opened?.projectId})`,
  );
  // The app sidebar may be on its rail here: the expand the setup's open file
  // made lent it, and any task opened from an overview takes it back.
  check((await sidebarFoot(ctx, 'either'))?.selected, 'orchestrator: its row shows it selected');

  const menu = await headerMenu(ctx);
  check(
    menu.length > 0 && !menu.some((item) => /^(Archive|Delete)/.test(item)),
    `orchestrator: its More menu offers no Archive or Delete (${menu.join(', ')})`,
  );

  await openTaskSettings(ctx, taskId);
  const modes = await permissionModes(ctx);
  check(
    modes?.some((mode) => mode.startsWith('Yolo')),
    `orchestrator: Task settings offers Yolo, as a task's do (${modes})`,
  );

  await inPage(() => window.__dashSmoke.useUi.getState().openSettings('claude-code'));
  const command = await until(
    () =>
      [...document.querySelectorAll('[role=dialog] code')]
        .map((c) => c.innerText)
        .find((text) => text.includes(' --bg --name Orchestrator ')) ?? false,
  );
  check(
    command && command.includes('--append-system-prompt'),
    `orchestrator: Settings → Claude shows the command its session runs (${command})`,
  );
  await inPage(() => window.__dashSmoke.useUi.getState().closeSettings());

  await headerMenu(ctx, 'Memories');
  const memories = await until(() => document.body.innerText.includes("The orchestrator's memory"));
  check(
    memories,
    "orchestrator: More → Memories shows its memory pane, named as the orchestrator's",
  );

  await navigate(null);
  const kept = await until(
    (id) =>
      window.__dashSmoke?.useProjects.getState().activeTaskId === id &&
      document.querySelector('h1')?.innerText.trim() === 'Orchestrator',
    taskId,
  );
  check(kept, 'orchestrator: a reload keeps it selected');

  // A project jump leaves it: the project's task shows under its own project,
  // never the orchestrator's task under another.
  await inPage(() => window.__dashSmoke.runCommand('project.jump.2'));
  const jumped = await until((id) => {
    const s = window.__dashSmoke.useProjects.getState();
    const owner = s.tasksByProject[s.activeProjectId]?.find((t) => t.id === s.activeTaskId);
    return s.activeProjectId && s.activeTaskId !== id && { owned: !!owner };
  }, taskId);
  check(
    jumped?.owned,
    "orchestrator: a project jump from it selects that project's own task, not it",
  );
  await inPage(() => window.__dashSmoke.runCommand('orchestrator.open'));
  const reopened = await until(
    (id) => window.__dashSmoke.useProjects.getState().activeTaskId === id,
    taskId,
  );
  check(reopened, 'orchestrator: Open orchestrator selects it again');

  await inPage(() => window.__dashSmoke.useSettings.getState().setSidebarCollapsed(true));
  const rail = await sidebarFoot(ctx, 'rail');
  check(
    rail && !rail.inScroller && rail.item.bottom <= rail.settings.top + 1,
    `orchestrator: on the rail, its orb is below the sessions and above the icon buttons (${rail ? `ends ${rail.item.bottom}, Settings at ${rail.settings.top}` : 'none'})`,
  );
  check(
    rail?.caption === 'or',
    `orchestrator: on the rail, its item carries its initials (${rail?.caption})`,
  );
  await inPage(() => window.__dashSmoke.useSettings.getState().setSidebarCollapsed(false));

  await inPage(() => window.__dashSmoke.useSettings.getState().setOrchestratorEnabled(false));
  const gone = await until(
    () =>
      !window.__dashSmoke.useProjects.getState().activeTaskId &&
      ![...document.querySelectorAll('[data-row-label]')].some(
        (b) => b.innerText.trim() === 'Orchestrator',
      ),
  );
  check(gone, 'orchestrator: its setting off takes its row away and deselects it');
  await inPage(() => window.__dashSmoke.useSettings.getState().setOrchestratorEnabled(true));
  check(await sidebarFoot(ctx, 'row'), 'orchestrator: its setting on brings its row back');

  if (firstTask) await select(ctx, firstTask);
}
