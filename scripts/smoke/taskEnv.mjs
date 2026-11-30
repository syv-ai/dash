// Task settings' Environment (D159): a task's saved env value stays in main.
// The renderer gets the variable's name and that it is saved, never the value:
// not in the task it holds, not in the dialog. Leaves the task's env as it was.

const SECRET = 'smoke-secret-value';

/** Saves an env var on the app's first task, opens its Task settings and checks
 *  that neither the store nor the dialog holds the value. */
export async function taskEnvChecks({ inPage, until, check }) {
  const saved = await inPage(async (secret) => {
    const { ipc } = await import('/platform/index.ts');
    const { useProjects } = await import('/state/projects/index.ts');
    const task = Object.values(useProjects.getState().tasksByProject).flat()[0];
    if (!task) return null;
    const resp = await ipc().updateTask({
      taskId: task.id,
      patch: { launchOptions: { env: { SMOKE_VAR: secret } } },
    });
    return { taskId: task.id, env: resp.data?.env, leaked: JSON.stringify(resp).includes(secret) };
  }, SECRET);
  if (
    !check(
      saved?.env?.SMOKE_VAR === 'saved' && !saved.leaked,
      `task env: saving a value answers with its name only (${JSON.stringify(saved)})`,
    )
  ) {
    return;
  }

  const inStore = await until(async (taskId) => {
    const { useProjects } = await import('/state/projects/index.ts');
    return Object.values(useProjects.getState().tasksByProject)
      .flat()
      .find((t) => t.id === taskId)?.env?.SMOKE_VAR;
  }, saved.taskId);
  check(inStore === 'saved', `task env: the store holds the name, not the value (${inStore})`);

  await inPage(async (taskId) => {
    const { useProjects } = await import('/state/projects/index.ts');
    const { useUi } = await import('/state/ui/index.ts');
    const task = Object.values(useProjects.getState().tasksByProject)
      .flat()
      .find((t) => t.id === taskId);
    useUi.getState().setTaskSettingsTarget(task);
  }, saved.taskId);
  const row = await until(() => {
    const dialog = [...document.querySelectorAll('[role=dialog]')].at(-1);
    const input = dialog?.querySelector('input[aria-label="SMOKE_VAR value, saved"]');
    return input ? { value: input.value, placeholder: input.placeholder } : null;
  });
  const leaked = await inPage(
    (secret) =>
      [...document.querySelectorAll('[role=dialog]')].some((d) => d.outerHTML.includes(secret)),
    SECRET,
  );
  check(
    row?.value === '' && row.placeholder === 'Saved' && !leaked,
    `task env: Task settings shows the variable as saved, without its value (${JSON.stringify({ row, leaked })})`,
  );

  await inPage(() =>
    [...document.querySelectorAll('[role=dialog]')]
      .at(-1)
      ?.querySelector('[aria-label=Close]')
      ?.click(),
  );
  await until(() => ![...document.querySelectorAll('[role=dialog]')].length);
  await inPage(async (taskId) => {
    const { ipc } = await import('/platform/index.ts');
    await ipc().updateTask({ taskId, patch: { launchOptions: { env: {} } } });
  }, saved.taskId);
}
