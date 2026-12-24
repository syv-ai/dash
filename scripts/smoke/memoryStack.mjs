// Agent's Memory, whose section headings stay in reach at the list's edges
// (`StackList`): layout and scrolling, which the Node tests have none of. In a
// short window only the current section's heading is held, in a tall one all
// are; in both, ↓ and ↑ through every row leave each one whole between them.
// A folded section's heading, pressed at the bottom edge, opens the section
// and takes it to its place under the headings before it. No sliver of a row
// shows at a heading's edges at any scroll offset. search.mjs calls this with
// Memory shown, on the fixture's first task; the window's height is emulated.

const SETTLE_MS = 1200;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Page helpers: the list, its headings, and what a row's box meets. */
const PAGE = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const headings = () => [...document.querySelectorAll('.stack-heading')].filter((h) => h.checkVisibility());
  const list = () => { let el = headings()[0]; while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement; return el; };
  const box = (el) => el.getBoundingClientRect();
  const heading = (name) => headings().find((h) => h.textContent.includes(name));
`;

export async function memoryStackChecks({ inPage, check, send }) {
  const run = (body) => inPage(`async () => { ${PAGE} ${body} }`);
  const { zoom } = (await send('Page.getLayoutMetrics')).cssVisualViewport;
  const width = await run(`return window.innerWidth;`);
  /** The window at `height` px of the screen's, `scale` device pixels each. */
  const emulate = async (height, scale = 0) => {
    await send('Emulation.setDeviceMetricsOverride', {
      width: Math.round(width * zoom),
      height,
      deviceScaleFactor: scale,
      mobile: false,
    });
    await sleep(SETTLE_MS);
  };
  const arrow = async (key, vk) => {
    const k = { key, code: key, windowsVirtualKeyCode: vk };
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  };
  /** ↓ to the last row and ↑ back: the rows that rested partly out of sight. */
  const walk = async () => {
    const rows = await run(`
      list().scrollTop = 0;
      const rows = [...list().querySelectorAll('[data-key]')].filter((r) => r.checkVisibility({ visibilityProperty: true }));
      rows[0].focus();
      return rows.length;
    `);
    const hidden = [];
    for (const [key, vk] of [
      ['ArrowDown', 40],
      ['ArrowUp', 38],
    ]) {
      for (let i = 1; i < rows; i++) {
        await arrow(key, vk);
        const row = await run(`
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const row = document.activeElement;
          if (!row.dataset.key) return 'focus lost';
          const at = box(row), within = box(list());
          const under = headings().some((h) => box(h).top < at.bottom - 1 && box(h).bottom > at.top + 1);
          return under || at.top < within.top - 1 || at.bottom > within.bottom + 1 ? row.dataset.key : null;
        `);
        if (row) hidden.push(`${key} ${row}`);
      }
    }
    return { rows, hidden };
  };
  /** The most headings held at the list's edges, away from their sections, over the whole scroll, and the fewest in sight. */
  const held = () =>
    run(`
      const l = list();
      const inSight = (h) => box(h).bottom > box(l).top + 1 && box(h).top < box(l).bottom - 1;
      const away = (h) => Math.abs(box(h).top - box(h.previousElementSibling).top) >= 1;
      let most = 0, fewest = Infinity;
      for (let i = 0; i <= 10; i++) {
        l.scrollTop = ((l.scrollHeight - l.clientHeight) * i) / 10;
        await wait(60);
        const shown = headings().filter(inSight);
        most = Math.max(most, shown.filter(away).length);
        fewest = Math.min(fewest, shown.length);
      }
      return { height: l.clientHeight, headings: headings().length, most, fewest };
    `);

  try {
    await emulate(760);
    const short = await held();
    const shortWalk = await walk();
    check(
      short.headings === 5 && short.most === 1 && shortWalk.hidden.length === 0,
      `memory: a short list holds one heading at a time, each row whole as the keys reach it (${JSON.stringify({ ...short, ...shortWalk })})`,
    );

    await emulate(1500);
    const tall = await held();
    const tallWalk = await walk();
    check(
      tall.fewest === tall.headings && tallWalk.hidden.length === 0,
      `memory: a tall list holds every heading, no row under them (${JSON.stringify({ ...tall, ...tallWalk })})`,
    );

    const reached = await run(`
      const l = list();
      l.scrollTop = l.scrollHeight;
      await wait(200);
      const name = 'Project';
      heading(name).querySelector('button').click(); // to its section
      await wait(1500);
      heading(name).querySelector('button').click(); // which it now folds
      await wait(700);
      const folded = !heading(name).nextElementSibling.querySelector('.collapse-grid > [data-state=open]');
      l.scrollTop = 0;
      await wait(300);
      heading(name).querySelector('button').click();
      await wait(2200);
      return {
        folded,
        open: !!heading(name).nextElementSibling.querySelector('.collapse-grid > [data-state=open]'),
        // Under the headings before it, stacked at the top.
        short: Math.round(box(heading(name)).top - box(l).top) - 40 * headings().indexOf(heading(name)),
        rest: Math.round(l.scrollHeight - l.clientHeight - l.scrollTop),
      };
    `);
    check(
      reached.folded && reached.open && Math.abs(reached.short) <= 1,
      `memory: a folded section's stacked heading opens it and goes all the way there (${JSON.stringify(reached)})`,
    );

    await emulate(1500, SCALE);
    const slivers = await sliverChecks(run, send, zoom);
    check(
      slivers.length === 0,
      `memory: no sliver of a row at the headings' edges (${JSON.stringify(slivers.slice(0, 5))}, ${slivers.length} offsets)`,
    );
  } finally {
    await send('Emulation.clearDeviceMetricsOverride');
    await sleep(SETTLE_MS);
    await run(`if (list()) list().scrollTop = 0;`);
  }
}

/** The sliver check's device pixels to one of the window's: a fraction, as the zoom's steps then land between them. */
const SCALE = 1.5;

/**
 * The scroll offsets where a pixel row at a held heading's edge isn't one
 * colour across: between two stacked headings and at the list's own edges
 * there is only fill, so anything else is the text of a row behind. Read from
 * the whole window's pixels, as a clip's would be resampled.
 */
async function sliverChecks(run, send, zoom) {
  const found = [];
  for (let offset = 200; offset < 520; offset += 17) {
    // Each strip from two CSS px inside a band, clear of its text, to the next band or the list's edge.
    const strips = await run(`
      const l = list();
      l.scrollTop = ${offset};
      document.activeElement?.blur?.();
      await wait(250);
      const L = box(l), hs = headings().map(box);
      const strips = [];
      for (const [i, h] of hs.entries()) {
        const next = hs[i + 1];
        if (next && next.top - h.bottom < 1) strips.push([h.bottom - 2, next.top + 6]);
      }
      if (hs[0].top - L.top < 1) strips.push([L.top, L.top + 6]);
      if (L.bottom - hs.at(-1).bottom < 1) strips.push([hs.at(-1).bottom - 2, L.bottom]);
      return strips.map(([top, bottom]) => ({ left: L.left + 20, right: L.right - 40, top, bottom }));
    `);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const uneven = await run(`
      const img = new Image();
      img.src = 'data:image/png;base64,${data}';
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const at = c.getContext('2d', { willReadFrequently: true });
      at.drawImage(img, 0, 0);
      const px = (css) => css * ${zoom * SCALE};
      return ${JSON.stringify(strips)}.flatMap(({ left, right, top, bottom }) => {
        const x = Math.ceil(px(left)), width = Math.floor(px(right)) - x;
        const rows = [];
        for (let y = Math.ceil(px(top)); y < Math.floor(px(bottom)); y++) {
          const { data } = at.getImageData(x, y, width, 1);
          const ink = data.filter((_, i) => i % 4 === 0);
          if (Math.max(...ink) - Math.min(...ink) > 6) rows.push(y);
        }
        return rows;
      });
    `);
    if (uneven.length > 0) found.push({ offset, rows: uneven });
  }
  return found;
}
