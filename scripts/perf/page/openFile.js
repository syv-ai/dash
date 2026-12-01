// Run in the page by perf:switch and perf:profile (--open task:file): select
// the task, open the file from its Files tab and wait for the editor, which
// expands the task sidebar.
async function run({ task, file }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (probe, what) => {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const found = probe();
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`task ${task}: ${what}`);
      await sleep(150);
    }
  };
  if (!document.querySelector(`[role=treeitem][data-key="t:t${task}"]`)) {
    document.querySelector('[aria-label="Show sidebar"]')?.click();
    await sleep(900);
  }
  (
    await until(() => document.querySelector(`[role=treeitem][data-key="t:t${task}"]`), 'no row')
  ).click();
  const tab = await until(
    () =>
      [...document.querySelectorAll('[role=tab]')].find((t) => /^Files/.test(t.innerText.trim())),
    'no Files tab',
  );
  if (tab.getAttribute('aria-selected') !== 'true') tab.click();
  const row = await until(
    () =>
      [...document.querySelectorAll('[role=treeitem][data-key*=":f:"]')].find((r) =>
        r.dataset.key.endsWith(`:f:${file}`),
      ),
    `no ${file} in the Files tree`,
  );
  row.click();
  await until(
    () => document.querySelector('.monaco-editor .view-lines')?.innerText.trim().length,
    `${file} did not open in an editor`,
  );
  return true;
}
