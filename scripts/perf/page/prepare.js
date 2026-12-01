// Run in the page by perf:up (cdpClient.mjs runPage): wait for the project
// list, unfold every project so each task row is there to click, and dismiss
// the ports offer. Resolves with the number of task rows.
async function run() {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const deadline = Date.now() + 20_000;
  while (!document.querySelector('[role=treeitem][data-key^="p:"]')) {
    if (Date.now() > deadline) throw new Error('the project list did not render');
    await sleep(250);
  }
  for (let i = 0; i < 50; i++) {
    const fold = document.querySelector(
      '[role=treeitem][data-key^="p:"][aria-expanded=false] [aria-label=Expand]',
    );
    if (!fold) break;
    fold.click();
    await sleep(300);
  }
  [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Not now')?.click();
  return document.querySelectorAll('[role=treeitem][data-key^="t:"]').length;
}
