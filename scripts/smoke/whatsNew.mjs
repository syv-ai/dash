// The What's-new dialog. On the newest bundled notes, whatever they hold: what
// it names and says (the headline as its title, the summary as its
// description), its steps, its footer and where the focus lands. On a fixture
// note of eight steps: its reveal, the steps one after another, and under
// reduced motion on its last frame at once. Every wait is `until`'s, so a
// missing element fails rather than hangs. cdp.mjs calls this in the app, and
// `openWhatsNewNewest` for its screenshots; dialogs.mjs checks how it closes.

/** A note of eight steps on the keyboard scene, for the reveal's checks. */
const FIXTURE = {
  version: '0.0.1',
  headline: 'Smoke fixture',
  scene: 'keyboard',
  summary: 'A fixture note.',
  steps: Array.from({ length: 8 }, (_, i) => ({ area: `Area ${i + 1}`, text: 'Do this.' })),
};
/** Each step's reveal delay (ms): 0.6 × calm + 0.4 × quick × its place, the
 *  first step's place 4, capped at 9 (`LAST_PLACE`, WhatsNewDialog). */
const DELAYS = [4, 5, 6, 7, 8, 9, 9, 9].map((place) => 0.6 * 320 + 0.4 * 150 * place);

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

/** Open the dialog on `FIXTURE`; it shows once its steps have rendered (or `until` gives up). */
async function openFixture(inPage, until) {
  await inPage(async (note) => {
    const { useWhatsNew } = await import('/features/notifications/whatsNew.ts');
    useWhatsNew.setState({ shown: { version: note.version, notes: [note] } });
  }, FIXTURE);
  return until(
    (n) => document.querySelectorAll('[role=dialog] li').length === n,
    FIXTURE.steps.length,
  );
}

/** Each step's reveal delay, as the page computes it. */
const delays = (inPage) =>
  inPage(() =>
    [...document.querySelectorAll('[role=dialog] li')].map((li) =>
      Math.round(li.getAnimations()[0]?.effect.getComputedTiming().delay ?? -1),
    ),
  );

export async function whatsNewChecks({ send, inPage, until, check }) {
  const note = await openWhatsNewNewest(inPage);
  if (!check(note, "what's new: there are bundled notes to show")) return;
  // Its title, not a step: a note may have none.
  const shown = await until((headline) => {
    const dialog = [...document.querySelectorAll('[role=dialog]')].at(-1);
    const title = document.getElementById(dialog?.getAttribute('aria-labelledby') ?? '');
    return title?.innerText.trim() === headline;
  }, note.headline);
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

  const seen = (await openFixture(inPage, until)) && (await delays(inPage));
  check(
    JSON.stringify(seen) === JSON.stringify(DELAYS),
    `what's new: the steps rise one after another, capped after six (delays ${JSON.stringify(seen)}, expected ${JSON.stringify(DELAYS)})`,
  );
  await closeWhatsNewNow(inPage, until);

  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  try {
    const reduced = (await openFixture(inPage, until)) && (await read(inPage));
    check(
      // 325px: the keyboard scene's ring at rest, on the row's button.
      reduced?.lastStepOpacity === 1 && reduced.ringX === '325px',
      `what's new: under reduced motion it is on its last frame as it shows (${JSON.stringify({ opacity: reduced?.lastStepOpacity, ringX: reduced?.ringX })})`,
    );
    await closeWhatsNewNow(inPage, until);
  } finally {
    await send('Emulation.setEmulatedMedia', { features: [] });
  }
}
