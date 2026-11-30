// The task sidebar's view row at five widths, narrow on Files: which tabs it
// shows (labels and counts) and whether its end control (Details) shows,
// with Details off and on; at 200px, under the tabs' least and the end's,
// the end gives way. cdp.mjs calls this on the fixture's first task;
// `EXPECTED` is what the row showed when this check was written (B5a).

const WIDTHS = [200, 250, 300, 420, 800];

/** Per width, Details off then on: the tabs' text, and whether the end shows. */
const TABS = ['Files 2', 'History', 'Agent'];
const EXPECTED = Object.fromEntries(
  WIDTHS.flatMap((w) => [
    [`${w}px`, { tabs: TABS, end: w > 200 }],
    [`${w}px, Details on`, { tabs: TABS, end: w > 200 }],
  ]),
);

export async function viewRowChecks({ inPage, check }) {
  const seen = await inPage(
    `async (widths) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const list = document.querySelector('[aria-label="Task sidebar view"]');
      if (!list) return null;
      const end = () => document.querySelector('[aria-label="Details"], [aria-label="Hide details"]');
      let row = list;
      while (row && !row.contains(end())) row = row.parentElement;
      if (!row) return null;
      const tabs = () => [...list.querySelectorAll('[role=tab]')].map((t) => t.innerText.trim().replace(/\\s+/g, ' '));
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
          out[w + 'px' + (pressed ? ', Details on' : '')] = { tabs: tabs(), end: shown() };
        }
        row.style.width = '';
      }
      // Details off again: back to the view it left.
      if (document.querySelector('[aria-label="Hide details"]')) end().click();
      await wait(600);
      return out;
    }`,
    WIDTHS,
  );
  if (!check(seen, 'view row: the task sidebar shows its view row and Details')) return;
  for (const [at, want] of Object.entries(EXPECTED)) {
    check(
      JSON.stringify(seen[at]) === JSON.stringify(want),
      `view row at ${at}: the same tabs and end (${JSON.stringify(seen[at])})`,
    );
  }
}
