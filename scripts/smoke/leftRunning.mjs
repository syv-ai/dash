// What a task's session starts and leaves running on its own, through the app's own wiring: the
// tag in the task's settings file, the read of the processes' environments, and the answer of
// `dashctl system get`. The stub Claude Code runs no commands, so the check starts one as Claude
// Code does: with the settings file's `env`, from a shell that ends at once.

import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { withoutCaller } from '../instance/fixture.mjs';
import { callAs } from './controlApi.mjs';
import { select } from './nav.mjs';

const run = promisify(execFile);

/** Longer than Dash answers with the reading before (`REPORT_FRESH_MS`). */
const READ_AGAIN_MS = 2_500;

export async function leftRunningChecks({ inPage, check }, plan) {
  if (!plan) {
    console.log('      (the left-running check needs --fresh: no fixture plan here)');
    return;
  }
  const task = plan.tasks.find((t) => t.dashAccess);
  // Opened, so its session's start writes the settings file.
  await select({ inPage }, `t:${task.id}`);
  const settings = join(plan.userData, 'task-settings', `${task.id}.json`);
  let env = null;
  for (let i = 0; i < 60 && !env; i++) {
    try {
      ({ env } = JSON.parse(readFileSync(settings, 'utf8')));
    } catch {
      await sleep(250);
    }
  }
  if (!check(env?.DASH_TASK, "the task's session tags what it starts")) return;

  const { stdout } = await run(
    '/bin/sh',
    [
      '-c',
      'nohup "$0" -e "setTimeout(() => {}, 120000)" >/dev/null 2>&1 & echo $!',
      process.execPath,
    ],
    { env: { ...withoutCaller(process.env), ...env } },
  );
  const pid = Number(stdout);
  const listed = async () => {
    const { result } = await callAs(plan.userData, task.id, 'system.get');
    return result?.tasks?.find((t) => t.taskId === task.id) ?? null;
  };
  try {
    // Its environment is the shell's until the program is loaded.
    await sleep(500);
    const found = await listed();
    const row = found?.processes.find((p) => p.pid === pid);
    check(
      row?.detached === true && found.memoryBytes === null,
      `what a command left running shows under its task, which has no session (${JSON.stringify(found)})`,
    );
  } finally {
    process.kill(pid);
  }
  await sleep(READ_AGAIN_MS);
  const after = await listed();
  check(after === null, `and goes with it (${JSON.stringify(after)})`);
}
