// Run in the page by perf:type: focus what the keys go to. `terminal` is the
// active task's (the first task is selected when none is shown); `input` is a
// bare <input> added for the comparison; `release` removes that input.
async function run({ target }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const PROBE = 'perf-probe-input';
  if (target === 'release') {
    document.getElementById(PROBE)?.remove();
    return 'released';
  }
  if (target === 'input') {
    let input = document.getElementById(PROBE);
    if (!input) {
      input = document.createElement('input');
      input.id = PROBE;
      input.style.cssText = 'position:fixed;top:8px;left:8px;z-index:2147483647';
      document.body.append(input);
    }
    input.focus();
    return document.activeElement === input ? 'a bare input' : null;
  }
  const shown = () =>
    [...document.querySelectorAll('.xterm .xterm-helper-textarea')].find(
      (area) => area.closest('.xterm').offsetParent !== null,
    );
  if (!shown()) {
    document.querySelector('[role=treeitem][data-key^="t:"]')?.click();
    for (let i = 0; i < 60 && !shown(); i++) await sleep(250);
  }
  const area = shown();
  if (!area) throw new Error('no terminal is shown');
  area.focus();
  return document.activeElement === area ? 'the active task terminal' : null;
}
