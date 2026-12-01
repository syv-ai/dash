// Run in the page by perf:switch and perf:profile (drive.mjs): one task
// switch, a DOM click on the task's sidebar row. While an editor is open the
// left sidebar is folded, so its overlay is opened first, before the mark.
// Resolves with the ms from the click to the first frame after it.
async function run({ task, mark }) {
  const row = () => document.querySelector(`[role=treeitem][data-key="t:t${task}"]`);
  if (!row()) {
    document.querySelector('[aria-label="Show sidebar"]')?.click();
    await new Promise((resolve) => setTimeout(resolve, 900));
  }
  const target = row();
  if (!target) throw new Error(`no sidebar row for task ${task}`);
  if (mark) performance.mark(mark);
  const start = performance.now();
  target.click();
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  return Math.round(performance.now() - start);
}
