// Creating a task and starting its session, which no seeded task walks: New
// task on the fixture's first project (a worktree on a new branch, as its
// folder already holds task 1), the task under its project, its session
// dispatched to the Claude Code stub, which answers with a job of its own
// (scripts/instance/fixture.mjs), and its terminal attached to that job, idle.
// With the run's own fixture (`plan`, --fresh), `dashctl tasks create` makes a
// second one through the control API, and the file those sessions' commands
// source for DASH_CPU_BUDGET holds one, as the one for their priority holds the
// clamp on macOS. Both tasks are deleted again, worktree, branch and job, and
// the task selected before is selected again. cdp.mjs calls this in the app.

import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { withoutCaller } from '../instance/fixture.mjs';
import { sleep } from '../instance/process.mjs';
import { select } from './nav.mjs';

const PROJECT = 'p1';
const DIALOG_TASK = 'smoke dialog task';
const API_TASK = 'smoke api task';

/** The task named `name` once its row is in the sidebar: its id, and whether the row sits under PROJECT. */
const taskRow = ({ until }, name) =>
  until(
    (taskName, projectKey) => {
      // An open editor folds the sidebar to its rail.
      document.querySelector('[aria-label="Show sidebar"]')?.click();
      document
        .querySelector(`[role=treeitem][data-key="${projectKey}"] [aria-label=Expand]`)
        ?.click();
      const rows = [
        ...document.querySelectorAll('[role=tree][aria-label=Projects] [role=treeitem]'),
      ];
      const at = rows.findIndex(
        (r) => r.dataset.key.startsWith('t:') && r.innerText.trim().startsWith(taskName),
      );
      if (at < 0) return null;
      const project = rows.slice(0, at).findLast((r) => r.dataset.key.startsWith('p:'));
      return {
        id: rows[at].dataset.key.slice(2),
        underProject: project?.dataset.key === projectKey,
      };
    },
    name,
    `p:${PROJECT}`,
  );

/** Task `id`'s session once its terminal shows the stub's prompt: the job it attached to, its state and its row's dot. */
const startedSession = ({ until }, id) =>
  until((taskId) => {
    const { sessionRegistry, useRuntime } = window.__dashSmoke;
    const buffer = sessionRegistry.get(taskId)?.terminal?.buffer.active;
    const first = buffer?.getLine(0)?.translateToString(true) ?? '';
    const job = /Claude Code stub \(([0-9a-f]{8})\)/.exec(first)?.[1];
    const state = useRuntime.getState().taskActivity[taskId]?.state;
    const row = document.querySelector(`[role=treeitem][data-key="t:${taskId}"]`);
    const dot = row?.querySelector('[aria-label=Idle]') ? 'Idle' : null;
    return job && state === 'idle' && dot ? { job, state, dot } : null;
  }, id);

/** Fill New task for PROJECT and create it: a name, a new branch, not pushed (the fixture has no remote). */
async function createFromDialog({ inPage, until, send }) {
  await inPage(
    (key) =>
      document.querySelector(`[role=treeitem][data-key="${key}"] [aria-label="New task"]`)?.click(),
    `p:${PROJECT}`,
  );
  const named = await until(() => {
    const input = document.querySelector('[role=dialog] input');
    input?.focus();
    return input && document.activeElement === input;
  });
  if (!named) return 'New task did not open with its name field';
  await send('Input.insertText', { text: DIALOG_TASK });
  return inPage(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const dialog = () => document.querySelector('[role=dialog]');
    const toggle = async (label, on) => {
      for (let i = 0; i < 20; i++) {
        const control = [...(dialog()?.querySelectorAll('[role=switch]') ?? [])].find(
          (s) => document.querySelector(`label[for="${s.id}"]`)?.innerText.trim() === label,
        );
        if (control) {
          if ((control.getAttribute('aria-checked') === 'true') !== on) control.click();
          return true;
        }
        await wait(100);
      }
      return false;
    };
    if (!(await toggle('New branch', true))) return 'no New branch switch';
    if (!(await toggle('Push the branch', false))) return 'no Push the branch switch';
    await wait(300);
    const create = [...dialog().querySelectorAll('button')].find(
      (b) => b.innerText.trim() === 'Create task',
    );
    if (!create || create.disabled) return 'Create task is not enabled';
    create.click();
    for (let i = 0; i < 100 && dialog(); i++) await wait(200);
    return dialog() ? `the dialog stayed: ${dialog().innerText.slice(0, 200)}` : 'created';
  });
}

/** Delete task `id` as a person does: its row's menu, Delete, the dialog's defaults (worktree and branch). */
const deleteFromMenu = ({ inPage }, id) =>
  inPage(async (taskId) => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const row = () => document.querySelector(`[role=treeitem][data-key="t:${taskId}"]`);
    const box = row()?.getBoundingClientRect();
    if (!box) return 'no row';
    row().dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: box.left + 4,
        clientY: box.top + 4,
      }),
    );
    await wait(400);
    const item = [...document.querySelectorAll('[role=menuitem]')].find(
      (i) => i.innerText.trim() === 'Delete',
    );
    if (!item) return 'no Delete in its menu';
    item.click();
    let confirm;
    for (let i = 0; i < 20 && !confirm; i++) {
      await wait(100);
      confirm = [...document.querySelectorAll('[role=dialog] button')].find(
        (b) => b.innerText.trim() === 'Delete',
      );
    }
    if (!confirm) return 'no Delete task dialog';
    confirm.click();
    for (let i = 0; i < 100 && row(); i++) await wait(200);
    return row() ? 'the row stayed' : 'deleted';
  }, id);

/** The fixture's `dashctl` and stub, run as the person would, never as the caller's own Dash task. */
function fixtureTools(plan) {
  const run = promisify(execFile);
  const env = withoutCaller(process.env);
  return {
    dashctl: async (...args) =>
      JSON.parse(
        (await run(join(plan.userData, 'control', 'bin', 'dashctl'), args, { env })).stdout,
      ),
    /** PROJECT's local branches. */
    branches: async () => {
      const cwd = plan.projects.find((p) => p.id === PROJECT).path;
      const { stdout } = await run(
        'git',
        ['for-each-ref', '--format=%(refname:short)', 'refs/heads'],
        { cwd, env },
      );
      return stdout.split('\n').filter(Boolean);
    },
    /** The ids of the jobs the stub lists. */
    jobs: async () => {
      const { stdout } = await run(plan.claudeBin, ['agents', '--json'], { env });
      return JSON.parse(stdout).map((row) => row.id);
    },
  };
}

/** The tasks named as this group names its own, wherever a failed check left them. */
const ownTasks = ({ inPage }) =>
  inPage(
    (names) =>
      Object.values(window.__dashSmoke.useProjects.getState().tasksByProject)
        .flat()
        .filter((t) => names.includes(t.name))
        .map((t) => ({ id: t.id, name: t.name, path: t.path })),
    [DIALOG_TASK, API_TASK],
  );

/** New task → the sidebar → a started session; with `plan`, `dashctl tasks create` too; then both deleted. */
export async function newTaskChecks(ctx, plan) {
  const { inPage, until, check } = ctx;
  const selectedBefore = await inPage(() => window.__dashSmoke.useProjects.getState().activeTaskId);
  const tools = plan && fixtureTools(plan);
  // Others' jobs stay listed: the seeded ones, the orchestrator's among them,
  // and those an earlier group's restart dispatched for the fixture's tasks.
  const jobsBefore = new Set(tools ? await tools.jobs() : []);
  try {
    const created = await createFromDialog(ctx);
    check(created === 'created', `new task: New task creates a task (${created})`);
    const row = created === 'created' && (await taskRow(ctx, DIALOG_TASK));
    check(row?.underProject, `new task: its row shows under its project (${JSON.stringify(row)})`);
    if (row) {
      const session = await startedSession(ctx, row.id);
      check(
        session,
        `new task: its session starts, its terminal attached to a job of its own, idle (${JSON.stringify(session)})`,
      );
    }

    if (tools) {
      const budgetFile = join(plan.userData, 'session-env', 'cpu-budget.sh');
      const budget = existsSync(budgetFile) ? readFileSync(budgetFile, 'utf8') : 'no file';
      check(
        /^export DASH_CPU_BUDGET=[1-9]\d*$/m.test(budget),
        `new task: Dash wrote the CPU budget a session's commands read (${JSON.stringify(budget)})`,
      );
      if (process.platform === 'darwin') {
        const priorityFile = join(plan.userData, 'session-env', 'command-priority.sh');
        const priority = existsSync(priorityFile) ? readFileSync(priorityFile, 'utf8') : 'no file';
        check(
          priority.includes('taskpolicy -c utility'),
          `new task: Dash wrote the command priority they read, Low by default (${JSON.stringify(priority.slice(0, 80))})`,
        );
      }

      await inPage(() => window.__dashSmoke.useSettings.getState().setOrchestratorAccess(true));
      // Main writes the orchestrator token as the setting reaches it.
      const tokenFile = join(plan.userData, 'control', 'orchestrator-token');
      for (let i = 0; i < 50 && !existsSync(tokenFile); i++) await sleep(100);
      const api = await tools
        .dashctl('tasks', 'create', API_TASK, '--project', PROJECT)
        .catch((error) => ({ error: error.stderr || error.message }));
      check(
        api.session === 'started',
        `new task: dashctl tasks create starts its session (${JSON.stringify(api.error ?? api.session)})`,
      );
      const apiRow = api.task && (await taskRow(ctx, API_TASK));
      check(
        apiRow?.underProject && apiRow.id === api.task.id,
        `new task: the task dashctl created shows under its project (${JSON.stringify(apiRow)})`,
      );
    }
  } finally {
    for (const { id, name, path } of await ownTasks(ctx)) {
      const byApi = name === API_TASK && tools;
      if (!byApi) await taskRow(ctx, name);
      const deleted = byApi
        ? await tools
            .dashctl('tasks', 'delete', id, '--delete-branch')
            .then(() => 'deleted')
            .catch((error) => error.stderr || error.message)
        : await deleteFromMenu(ctx, id);
      const gone =
        deleted === 'deleted' &&
        (await until(
          (taskId) => !document.querySelector(`[role=treeitem][data-key="t:${taskId}"]`),
          id,
        ));
      check(
        gone && (!plan || !existsSync(path)),
        `new task: deleting ${name}${byApi ? ' with dashctl' : ' from its menu'} removes its row and worktree (${deleted})`,
      );
    }
    if (tools) {
      await inPage(() => window.__dashSmoke.useSettings.getState().setOrchestratorAccess(false));
      const left = (await tools.jobs()).filter((id) => !jobsBefore.has(id));
      check(left.length === 0, `new task: the stub lists no job of theirs after (${left})`);
      const branches = await tools.branches();
      check(
        branches.join() === 'main',
        `new task: their branches are deleted with them (${branches})`,
      );
    }
    if (selectedBefore) await select(ctx, `t:${selectedBefore}`);
  }
}
