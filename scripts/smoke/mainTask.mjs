// A main task and the tasks under it, in the app and through the control API:
// a task the fixture's third (Dash access) creates sits under it in the
// sidebar, a level in, and one that task creates sits beside it, not deeper;
// both see the last, which can't see up; its chevron folds them away and says
// how many there are, and a click on the row still opens the task. Then the two
// are moved, one under the other: no agent archives that one, and a person's
// archive asks first and leaves the task under it open, at the top level. All
// are deleted again.
// cdp.mjs calls this with --fresh, which knows the fixture's plan.

import { createRequire } from 'node:module';
import { callAs } from './controlApi.mjs';
import { select } from './nav.mjs';

/** Main's own modules, as the fixture compiled them (after this module loads). */
const { requireMain } = createRequire(import.meta.url)('../instance/mainModules.cjs');

/** The task rows from `mainId`'s to the next at its level, as [id, level], once `count` show. */
const groupRows = ({ until }, mainId, count) =>
  until(
    (id, wanted) => {
      const rows = [...document.querySelectorAll('[role=treeitem][data-key^="t:"]')].map((r) => [
        r.dataset.key.slice(2),
        Number(r.getAttribute('aria-level')),
      ]);
      const at = rows.findIndex(([key]) => key === id);
      if (at < 0) return null;
      const next = rows.findIndex(([, level], i) => i > at && level <= rows[at][1]);
      const group = rows.slice(at, next < 0 ? undefined : next);
      return group.length === wanted ? group : null;
    },
    mainId,
    count,
  );

const pressChevron = ({ inPage }, taskId, name) =>
  inPage(
    (id, label) => {
      const chevron = document.querySelector(
        `[role=treeitem][data-key="t:${id}"] [aria-label=${label}]`,
      );
      chevron?.click();
      return !!chevron;
    },
    taskId,
    name,
  );

export async function mainTaskChecks(ctx, plan) {
  const { check, until, inPage } = ctx;
  if (!plan) {
    console.log('      (the main task checks need --fresh: no fixture plan here)');
    return;
  }
  const { ORCHESTRATOR_TASK_ID } = requireMain('../shared/orchestrator.js');
  const main = plan.tasks.find((t) => t.dashAccess);
  const call = (as, name, input) => callAs(plan.userData, as, name, input);
  const selectedBefore = await inPage(() => window.__dashSmoke.useProjects.getState().activeTaskId);
  const made = [];
  const create = async (as, name) => {
    const { status, result } = await call(as, 'tasks.create', {
      projectId: main.projectId,
      name,
      baseRef: 'main',
      dashAccess: true,
    });
    if (result?.task) made.push(result.task.id);
    return result?.task ?? { status };
  };
  try {
    await inPage(
      (key) => document.querySelector(`[data-key="${key}"] [aria-label=Expand]`)?.click(),
      `p:${main.projectId}`,
    );
    const first = await create(main.id, 'smoke under main');
    const second = await create(first.id, 'smoke beside it');
    check(
      first.parentTaskId === main.id && second.parentTaskId === main.id,
      `main task: a task's own goes under it, and one that creates goes beside it (${JSON.stringify([first.parentTaskId, second.parentTaskId])})`,
    );
    const rows = await groupRows(ctx, main.id, 3);
    check(
      JSON.stringify(rows?.map(([, level]) => level)) === '[2,3,3]',
      `main task: both show a level under it (${JSON.stringify(rows)})`,
    );
    const seen = await Promise.all([
      call(main.id, 'tasks.get', { taskId: second.id }),
      call(first.id, 'tasks.get', { taskId: second.id }),
      call(second.id, 'tasks.get', { taskId: main.id }),
    ]);
    check(
      seen.map((s) => s.status).join() === '200,200,404',
      `main task: it and the creating task see the last one, which can't see up (${seen.map((s) => s.status)})`,
    );

    await pressChevron(ctx, main.id, 'Collapse');
    const folded = await groupRows(ctx, main.id, 1);
    const count = await inPage(
      (id) => !!document.querySelector(`[data-key="t:${id}"] [aria-label="2 tasks under it"]`),
      main.id,
    );
    check(folded && count, 'main task: its chevron folds them away, and it says there are 2');
    await select(ctx, `t:${main.id}`);
    check(
      await until((id) => window.__dashSmoke.useProjects.getState().activeTaskId === id, main.id),
      'main task: a click on its row opens it',
    );
    await pressChevron(ctx, main.id, 'Expand');
    check(await groupRows(ctx, main.id, 3), 'main task: its chevron shows them again');

    const moved = await inPage(
      async (id, mainId) => {
        const s = window.__dashSmoke.useProjects.getState();
        const task = (of) =>
          Object.values(s.tasksByProject)
            .flat()
            .find((t) => t.id === of);
        return (await s.moveTask(task(mainId), null)) && (await s.moveTask(task(id), mainId));
      },
      first.id,
      second.id,
    );
    check(
      moved && (await groupRows(ctx, second.id, 2)),
      'main task: one moved out takes the other under it',
    );
    const { status } = await call(ORCHESTRATOR_TASK_ID, 'tasks.archive', { taskId: second.id });
    check(status === 409, `main task: no agent archives it with a task under it open (${status})`);
    await inPage((id) => {
      void window.__dashSmoke.useProjects.getState().archiveTask(id);
    }, second.id);
    const asked = await until(() => {
      const dialog = document.querySelector('[role=alertdialog]');
      const box = dialog?.querySelector('[role=checkbox]');
      const archive = [...(dialog?.querySelectorAll('button') ?? [])].find(
        (b) => b.textContent.trim() === 'Archive',
      );
      if (!box || !archive) return null;
      const ticked = box.getAttribute('aria-checked');
      archive.click();
      return { ticked };
    });
    const after = await until(
      (id, archivedId) => {
        const all = Object.values(window.__dashSmoke.useProjects.getState().tasksByProject).flat();
        const task = (of) => all.find((t) => t.id === of);
        return task(archivedId)?.archivedAt && !task(id)?.archivedAt && !task(id)?.parentTaskId;
      },
      first.id,
      second.id,
    );
    check(
      asked?.ticked === 'false' && after && (await groupRows(ctx, first.id, 1)),
      'main task: its archive asks, and with the box left alone the task under it moves out, open',
    );
  } finally {
    const deleted = [];
    for (const taskId of made)
      deleted.push(
        (await call(ORCHESTRATOR_TASK_ID, 'tasks.delete', { taskId, deleteBranch: true })).status,
      );
    check(
      await groupRows(ctx, main.id, 1),
      `main task: with them deleted it is an ordinary task again (${deleted})`,
    );
    if (selectedBefore) await select(ctx, `t:${selectedBefore}`);
  }
}
