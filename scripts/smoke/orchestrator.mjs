// Dash's orchestrator through the control API, as its session's dashctl calls
// it: it lists every fixture project and their tasks and names any of them by
// --project, while a fixture task with Dash access (the third) still lists only
// its own. Each call is signed as the fixture's control folder signs a task's token. cdp.mjs calls
// this with --fresh, which knows the fixture's plan; without one it says so.

import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ROOT } from '../instance/process.mjs';

/** The fixed ids, from main as the fixture compiled it (after this module loads). */
const orchestratorIds = () =>
  createRequire(import.meta.url)(join(ROOT, 'dist/main/shared/orchestrator.js'));

/** A request to the fixture's control API as task `taskId`, its token signed as Dash signs it. */
function requestAs(userData, taskId, endpoint, init) {
  const dir = join(userData, 'control');
  const port = readFileSync(join(dir, 'control-port'), 'utf8').trim();
  const secret = Buffer.from(readFileSync(join(dir, 'secret'), 'utf8').trim(), 'hex');
  const caller = `task:${taskId}`;
  const token = createHmac('sha256', secret).update(caller).digest('hex');
  return fetch(`http://127.0.0.1:${port}${endpoint}`, {
    method: 'POST',
    ...init,
    headers: { ...init.headers, 'x-dash-caller': caller, authorization: `Bearer ${token}` },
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
