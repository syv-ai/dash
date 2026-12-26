// The task sidebar's view row by width, narrow on Files: which step its tabs are
// at (names and counts, names, icons and counts, icons; every tab alike, each
// named for assistive tech at all of them) and whether its end control
// (Details) shows, with Details off and on; at 140px, under the tabs' least and
// the end's, the end gives way. Then the row dragged narrow and wide again: each
// step is taken once a way, at the same width both ways. Then the sidebar itself
// at its least, 240px: Files still has its "All files" switch, and Agent's parts
// what is beside them. cdp.mjs calls this on
// the fixture's first task; `EXPECTED` is what the row showed when this check
// was written.

const TABS = ['Files 2', 'History', 'Agent'];
const STEP_AT = {
  140: 'icons',
  160: 'icons',
  200: 'icons and counts',
  250: 'names',
  300: 'names and counts',
  420: 'names and counts',
  800: 'names and counts',
};
const WIDTHS = Object.keys(STEP_AT).map(Number);

const EXPECTED = Object.fromEntries(
  WIDTHS.flatMap((w) => {
    const row = { tabs: TABS, step: STEP_AT[w], end: w > 140 };
    return [
      [`${w}px`, row],
      [`${w}px, Details on`, row],
    ];
  }),
);

export async function viewRowChecks(ctx) {
  const { inPage, check } = ctx;
  const seen = await inPage(
    `async (widths) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const list = document.querySelector('[aria-label="Task sidebar view"]');
      if (!list) return null;
      const end = () => document.querySelector('[aria-label="Details"], [aria-label="Hide details"]');
      let row = list;
      while (row && !row.contains(end())) row = row.parentElement;
      if (!row) return null;
      const tabEls = () => [...list.querySelectorAll('[role=tab]')];
      const tabs = () => tabEls().map((t) => t.innerText.trim().replace(/\\s+/g, ' '));
      const step = () => {
        const els = tabEls();
        const icons = els.filter((t) => t.querySelector('svg')).length;
        // A count shown is a badge; one for screen readers alone is not.
        const counts = els.some((t) => [...t.querySelectorAll('*')].some((e) => /^\\d+$/.test(e.textContent) && !e.closest('.sr-only')));
        const look = icons === els.length ? 'icons' : icons === 0 ? 'names' : 'mixed';
        return look + (counts ? ' and counts' : '');
      };
      const shown = () => {
        const el = end();
        return !!el && row.contains(el) && el.getBoundingClientRect().width > 0;
      };
      const out = {};
      for (const pressed of [false, true]) {
        if (pressed) end()?.click();
        await wait(600);
        for (const w of widths) {
          row.style.width = w + 'px';
          await wait(500);
          out[w + 'px' + (pressed ? ', Details on' : '')] = { tabs: tabs(), step: step(), end: shown() };
        }
        row.style.width = '';
      }
      // Details off again: back to the view it left.
      if (document.querySelector('[aria-label="Hide details"]')) end().click();
      await wait(600);
      const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const drag = async (way) => {
        const steps = [];
        for (const w of way) {
          row.style.width = w + 'px';
          await frames();
          if (steps.at(-1)?.step !== step()) steps.push({ step: step(), from: w });
        }
        return steps;
      };
      // Down to 160: under it Details gives way, and the tabs have its room.
      const down = Array.from({ length: 141 }, (_, i) => 300 - i);
      const dragged = { narrower: await drag(down), wider: await drag([...down].reverse()) };
      row.style.width = '';
      await wait(600);
      return { at: out, dragged };
    }`,
    WIDTHS,
  );
  if (!check(seen, 'view row: the task sidebar shows its view row and Details')) return;
  for (const [at, want] of Object.entries(EXPECTED)) {
    check(
      JSON.stringify(seen.at[at]) === JSON.stringify(want),
      `view row at ${at}: the same tabs, step and end (${JSON.stringify(seen.at[at])})`,
    );
  }
  const { narrower, wider } = seen.dragged;
  const order = narrower.map((s) => s.step);
  check(
    order.join() === 'names and counts,names,icons and counts,icons' &&
      wider.map((s) => s.step).join() === [...order].reverse().join() &&
      // A step starts, going wider, 1px over where the one below it did.
      narrower.slice(1).every((s, i) => wider.at(-1 - i).from === s.from + 1),
    `view row: dragged, it takes each step once a way, at one width (${JSON.stringify(seen.dragged)})`,
  );
  await leastChecks(ctx);
}

/** The sidebar at its least, on Files and on Agent, and back at the width it had. */
async function leastChecks({ inPage, check }) {
  const seen = await inPage(`async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const { layout, useLayout, runCommand } = window.__dashSmoke;
    const width = () => useLayout.getState().shown.inspector;
    const to = async (px) => {
      layout.actions.resizeSidebar('inspector', px);
      layout.actions.resizeEnded();
      await wait(600);
    };
    const visible = (el) => !!el && el.getBoundingClientRect().width > 0 && !el.closest('[aria-hidden=true]');
    const inList = (sel) => [...document.querySelectorAll('[data-pane=list] ' + sel)].filter(visible);
    const before = width();
    const wasAll = inList('[role=switch]')[0]?.getAttribute('aria-checked') === 'true';
    await to(useLayout.getState().reach.inspector.least);
    const least = width();
    runCommand('view.changes');
    await wait(600);
    const allFiles = inList('[role=switch]').length;
    runCommand('view.agent');
    await wait(600);
    const strip = document.querySelector('[aria-label="Scratchpad or memory"]').getBoundingClientRect();
    const copy = inList('[aria-label="Copy scratchpad path"]')[0]?.getBoundingClientRect();
    runCommand(wasAll ? 'view.files' : 'view.changes');
    await to(before);
    return { least, allFiles, beside: !!copy && copy.left >= strip.right, back: Math.abs(width() - before) < 1 };
  }`);
  check(
    seen.least === 240 && seen.allFiles === 1 && seen.beside && seen.back,
    `view row: at its least, 240px, the sidebar keeps Files' switch and what is beside Agent's parts (${JSON.stringify(seen)})`,
  );
}
