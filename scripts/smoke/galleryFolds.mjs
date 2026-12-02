// The gallery's folds (DetailSection, DisclosureButton, Expandable): what
// they say, that they keep their children, and their motion. cdp.mjs calls
// this in the gallery with the run's context.

const FOLDS_SECTION = 'DetailSection · DisclosureButton · Expandable';

/** Install `window.__folds` (the section's triggers) and `__foldOf(trigger)`
 *  (the `.collapse-grid` it folds: what `aria-controls` names, which a shut
 *  fold may name only while open, so each is opened once to find it; else the
 *  one beside it); the number of triggers. */
const findFolds = ({ until }) =>
  until(async (title) => {
    const section = [...document.querySelectorAll('section')].find(
      (s) => s.querySelector('h2')?.innerText === title,
    );
    if (!section) return 0;
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const gridOf = (t) => {
      const named = document.getElementById(t.getAttribute('aria-controls') ?? '');
      if (named) return named.closest('.collapse-grid');
      for (let el = t.parentElement, up = 0; el && up < 2; el = el.parentElement, up++) {
        const grid = el.querySelector('.collapse-grid');
        if (grid) return grid;
      }
      return null;
    };
    const folds = [...section.querySelectorAll('[aria-expanded]')];
    const grids = new Map();
    for (const t of folds) {
      const shut = t.getAttribute('aria-expanded') === 'false';
      if (shut) t.click();
      await wait(450);
      grids.set(t, gridOf(t));
      if (shut) t.click();
      await wait(450);
    }
    window.__folds = folds;
    window.__foldOf = (t) => grids.get(t) ?? null;
    return folds.length;
  }, FOLDS_SECTION);

/**
 * Click each fold and sample it: its `aria-expanded`, its grid's transition and
 * rows, its chevron's turn, 120ms in and once settled. Each is clicked back.
 */
const sampleFolds = ({ inPage }) =>
  inPage(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const px = (rows) => parseFloat(rows) || 0;
    const turn = (svg) => (svg ? parseFloat(getComputedStyle(svg).rotate) || 0 : null);
    const samples = [];
    for (const t of window.__folds) {
      const grid = window.__foldOf(t);
      const chevron = t.querySelector('svg');
      const before = {
        expanded: t.getAttribute('aria-expanded'),
        rows: grid && px(getComputedStyle(grid).gridTemplateRows),
        turn: turn(chevron),
      };
      t.click();
      await wait(120);
      const mid = {
        rows: grid && px(getComputedStyle(grid).gridTemplateRows),
        turn: turn(chevron),
      };
      await wait(450);
      const after = {
        expanded: t.getAttribute('aria-expanded'),
        rows: grid && px(getComputedStyle(grid).gridTemplateRows),
        turn: turn(chevron),
      };
      t.click();
      await wait(450);
      samples.push({
        name: t.innerText.replace(/\s+/g, ' ').trim(),
        duration: grid && getComputedStyle(grid).transitionDuration,
        chevronDuration: chevron && getComputedStyle(chevron).transitionDuration,
        before,
        mid,
        after,
        back: t.getAttribute('aria-expanded'),
      });
    }
    return samples;
  });

const between = (x, a, b) => x > Math.min(a, b) && x < Math.max(a, b);

/** The folds in the gallery: what they say, that they keep their children, and their motion. */
export async function galleryFoldChecks(ctx) {
  const { send, inPage, check } = ctx;
  if (!check(await findFolds(ctx), `the gallery shows "${FOLDS_SECTION}"`)) return;
  const calm = await inPage(
    () =>
      `${parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--motion-calm')) / 1000}s`,
  );
  const samples = await sampleFolds(ctx);
  check(
    samples.every(
      (s) =>
        s.after.expanded === String(s.before.expanded !== 'true') && s.back === s.before.expanded,
    ),
    `aria-expanded follows open (${samples.map((s) => `${s.name}: ${s.before.expanded}→${s.after.expanded}→${s.back}`).join('; ')})`,
  );
  const moving = samples.filter((s) => s.duration);
  check(
    moving.length >= 2 &&
      moving.every(
        (s) =>
          s.duration === calm &&
          s.chevronDuration === calm &&
          between(s.mid.rows, s.before.rows, s.after.rows) &&
          between(s.mid.turn, s.before.turn, s.after.turn),
      ),
    `the fold animates on the calm token (${calm}): rows and chevron mid-way at 120ms (${moving.map((s) => `${s.name}: ${s.duration}, rows ${Math.round(s.before.rows)}→${Math.round(s.mid.rows)}→${Math.round(s.after.rows)}, turn ${s.before.turn}→${Math.round(s.mid.turn)}→${s.after.turn}`).join('; ')})`,
  );
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  try {
    const reduced = (await sampleFolds(ctx)).filter((s) => s.duration);
    check(
      reduced.length >= 2 &&
        reduced.every(
          (s) =>
            s.duration === '0s' &&
            s.chevronDuration === '0s' &&
            s.mid.rows === s.after.rows &&
            s.mid.turn === s.after.turn,
        ),
      `the fold does not animate under reduced motion (${reduced.map((s) => `${s.name}: ${s.duration}`).join('; ')})`,
    );
  } finally {
    await send('Emulation.setEmulatedMedia', { features: [] });
  }
  const kept = await inPage(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const field = () => document.querySelector('[aria-label="Fold keeps this"]');
    const t = window.__folds.find((f) => f.innerText.includes('Context prompt'));
    const input = field();
    const mountedShut = t.getAttribute('aria-expanded') === 'false' && !!input;
    t.click();
    await wait(450);
    input.focus();
    document.execCommand('insertText', false, 'kept');
    t.click();
    await wait(450);
    const keptShut = field() === input && input.value === 'kept';
    t.click();
    await wait(450);
    const keptOpen = field()?.value === 'kept';
    t.click();
    await wait(450);
    return { mountedShut, keptShut, keptOpen };
  });
  check(
    kept.mountedShut && kept.keptShut && kept.keptOpen,
    `children stay mounted while shut, and keep what was typed (${JSON.stringify(kept)})`,
  );
  const hidden = await inPage(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const input = document.querySelector('[aria-label="Fold keeps this"]');
    const t = window.__folds.find((f) => f.innerText.includes('Context prompt'));
    input.focus();
    const focusableShut = document.activeElement === input;
    t.click();
    await wait(16);
    const shownOpening = getComputedStyle(input).visibility === 'visible';
    t.click();
    await wait(120);
    const shownClosing = getComputedStyle(input).visibility === 'visible';
    await wait(450);
    const hiddenShut = getComputedStyle(input).visibility === 'hidden';
    return { focusableShut, shownOpening, shownClosing, hiddenShut };
  });
  check(
    !hidden.focusableShut && hidden.shownOpening && hidden.shownClosing && hidden.hiddenShut,
    `a shut fold's content is out of the Tab order, and shows while it moves (${JSON.stringify(hidden)})`,
  );
}
