// The What's-new dialog on the newest bundled notes: what it names and says
// (the headline as its title, the summary as its description), its steps,
// its footer, where the focus lands, and its reveal: the steps one after
// another, and under reduced motion on its last frame at once. cdp.mjs calls
// this in the app, and `openWhatsNewNewest` for its screenshots; dialogs.mjs
// checks how it closes.

/** When the first step has risen (place 4: 0.6 × calm + 4 × 0.4 × quick + calm,
 *  752ms) and the last of twelve hasn't (place 9 starts at 732ms). */
const STAGGER_MS = 850;

/** Open the dialog on the newest bundled notes, as an update would; that note. */
export function openWhatsNewNewest(inPage) {
  return inPage(async () => {
    const { bundledNotes, compareVersions, notesSince } =
      await import('/features/notifications/releaseNotes.ts');
    const { useWhatsNew } = await import('/features/notifications/whatsNew.ts');
    const newest = [...bundledNotes].sort((a, b) => compareVersions(b.version, a.version))[0];
    if (!newest) return null;
    useWhatsNew.setState({
      shown: {
        version: newest.version,
        notes: notesSince(newest.version, undefined, bundledNotes),
      },
    });
    return newest;
  });
}

/** What the open dialog shows, read from the page. */
const read = (inPage) =>
  inPage(() => {
    const dialog = [...document.querySelectorAll('[role=dialog]')].at(-1);
    if (!dialog) return null;
    const byId = (attr) => document.getElementById(dialog.getAttribute(attr) ?? '')?.innerText;
    const steps = [...dialog.querySelectorAll('li')];
    const last = steps.at(-1);
    return {
      title: byId('aria-labelledby')?.trim(),
      description: byId('aria-describedby')?.replace(/\s+/g, ' ').trim(),
      areas: steps.map((li) => li.firstElementChild?.textContent),
      lastStepOpacity: last ? Number(getComputedStyle(last).opacity) : null,
      ringX: getComputedStyle(dialog.querySelector('.scene-ring') ?? dialog).x,
      sceneHidden: dialog.querySelector('svg')?.getAttribute('aria-hidden') === 'true',
      focused: document.activeElement === dialog,
      link: dialog.querySelector('footer a')?.getAttribute('href'),
      buttons: [...dialog.querySelectorAll('footer button')].map((b) => b.innerText.trim()),
    };
  });

/** Take the dialog down from its store, past its exit; dialogs.mjs checks
 *  that Esc and Got it close it. */
export async function closeWhatsNewNow(inPage, until) {
  await inPage(async () => {
    const { closeWhatsNew } = await import('/features/notifications/whatsNew.ts');
    closeWhatsNew();
  });
  await until(() => !document.querySelector('[role=dialog]'));
}

/**
 * Once the dialog mounts, timed in the page: each step's reveal delay, and
 * the first and last step's opacity `ms` later.
 */
const stagger = (inPage, ms) =>
  inPage(async (wait) => {
    const steps = () => [
      ...([...document.querySelectorAll('[role=dialog]')].at(-1)?.querySelectorAll('li') ?? []),
    ];
    while (steps().length === 0) await new Promise(requestAnimationFrame);
    const delays = steps().map(
      (li) => li.getAnimations()[0]?.effect.getComputedTiming().delay ?? null,
    );
    await new Promise((resolve) => setTimeout(resolve, wait));
    const opacity = (li) => Number(getComputedStyle(li).opacity);
    return { delays, first: opacity(steps()[0]), last: opacity(steps().at(-1)) };
  }, ms);

export async function whatsNewChecks({ send, inPage, until, check }) {
  const note = await openWhatsNewNewest(inPage);
  if (!check(note, "what's new: there are bundled notes to show")) return;
  const rise = await stagger(inPage, STAGGER_MS);
  check(
    rise?.delays.slice(0, 6).every((d, i, all) => d !== null && (i === 0 || d > all[i - 1])) &&
      rise.first === 1 &&
      rise.last < 1,
    `what's new: the steps rise one after another, the first in and the last still rising ${STAGGER_MS}ms after opening (${JSON.stringify(rise)})`,
  );
  const shown = await until(() => {
    const dialog = [...document.querySelectorAll('[role=dialog]')].at(-1);
    const last = [...(dialog?.querySelectorAll('li') ?? [])].at(-1);
    return last && getComputedStyle(last).opacity === '1';
  });
  const rest = shown && (await read(inPage));
  check(
    rest?.title === note.headline && rest.description === note.summary.replace(/`/g, ''),
    `what's new: named by its headline and described by its summary (${JSON.stringify({ title: rest?.title, description: rest?.description })})`,
  );
  check(
    JSON.stringify(rest?.areas) === JSON.stringify(note.steps.map((s) => s.area)),
    `what's new: one row per step, keyed by its area (${rest?.areas?.length} of ${note.steps.length})`,
  );
  check(
    rest?.focused && rest.sceneHidden,
    "what's new: the card has the focus on open, and the scene is hidden from screen readers",
  );
  check(
    rest?.link?.endsWith(`/v${note.version}`) && rest.buttons.at(-1) === 'Got it',
    `what's new: the footer links the GitHub release and ends on Got it (${JSON.stringify({ link: rest?.link, buttons: rest?.buttons })})`,
  );
  await closeWhatsNewNow(inPage, until);

  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  try {
    await openWhatsNewNewest(inPage);
    await until(() => document.querySelector('[role=dialog] li'));
    const reduced = await read(inPage);
    check(
      // 325px: the keyboard scene's ring at rest, on the row's button.
      reduced?.lastStepOpacity === 1 && (note.scene !== 'keyboard' || reduced.ringX === '325px'),
      `what's new: under reduced motion it is on its last frame as it shows (${JSON.stringify({ opacity: reduced?.lastStepOpacity, ringX: reduced?.ringX })})`,
    );
    await closeWhatsNewNow(inPage, until);
  } finally {
    await send('Emulation.setEmulatedMedia', { features: [] });
  }
}
