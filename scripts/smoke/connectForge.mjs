// The offer to fix what keeps a project's PRs out of reach
// (features/review/ConnectForge), which the task header shows where its PR
// button would be, the task details under "Pull requests" and the project's
// Pull requests tab: connect Azure DevOps (no connection, or a refused PAT),
// sign the GitHub CLI in, or install it. The gallery's PR section holds each,
// once per reason (`data-gallery-connect-forge="<reason>"` on the header's,
// `data-gallery-connect-note` on the details'); the fixture's second project
// is on GitHub with a signed-out `gh` (fixture.mjs), so its tab offers it for
// real. cdp.mjs calls these with its page helpers.

const ADO = { 'not-configured': 'Connect Azure DevOps', reconnect: 'Reconnect Azure DevOps' };
const GITHUB = { 'gh-signed-out': 'Sign in to GitHub', 'gh-missing': 'Install the GitHub CLI' };
const SIGN_IN = 'gh auth login';
/** What a GitHub offer's status line says when Check again finds gh still signed out. */
const STILL = 'Still not signed in.';
/** What every offer says of the PRs, Azure DevOps's ("its") and GitHub's alike. */
const WHY = /so Dash can't show (its|this project's) pull requests/;

/**
 * The header's offer is an icon button on the PR button's square, named for
 * what it does, in the `icon` ink of any icon button (the gallery's "Open
 * folder"), and its tooltip says why there are no PRs. Azure DevOps's details
 * line ends in a link of the action's name; GitHub's offer opens a popover
 * with `gh auth login` to copy and "Check again" (named by its why line),
 * and its details line holds the same command and a "Check again" link.
 */
export async function galleryConnectForgeChecks({ inPage, check }) {
  for (const [reason, label] of Object.entries({ ...ADO, ...GITHUB })) {
    const seen = await inPage(async (reason) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const holder = document.querySelector(`[data-gallery-connect-forge="${reason}"]`);
      const button = holder?.querySelector('button');
      const note = document.querySelector(`[data-gallery-connect-note="${reason}"] p`);
      const plain = document.querySelector('[data-heard] [aria-label="Open folder"]');
      if (!button || !note || !plain) return null;
      button.scrollIntoView({ block: 'center' });
      const links = [...note.querySelectorAll('a')].map((a) => a.textContent);
      const b = button.getBoundingClientRect();
      const at = { clientX: b.left + 4, clientY: b.top + 4, pointerType: 'mouse', bubbles: true };
      button.dispatchEvent(new PointerEvent('pointermove', at));
      // Past the tooltip's hover delay.
      await wait(1300);
      const tipId = button.getAttribute('aria-describedby');
      const tip = (tipId && document.getElementById(tipId)?.textContent) || '';
      button.dispatchEvent(new PointerEvent('pointerleave', { ...at, clientX: b.left - 1 }));
      document.dispatchEvent(
        new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 0 }),
      );
      await wait(500);
      return {
        name: button.getAttribute('aria-label'),
        text: button.textContent,
        icon: !!button.querySelector('svg'),
        size: [Math.round(b.width), Math.round(b.height)],
        popup: button.getAttribute('aria-haspopup'),
        tip,
        ink: getComputedStyle(button).color,
        iconInk: getComputedStyle(plain).color,
        links,
        linkInk: note.querySelector('a') ? getComputedStyle(note.querySelector('a')).color : null,
        noteCode: note.querySelector('code')?.textContent ?? null,
        noteCopy: !!note.querySelector('button[aria-label="Copy command"]'),
      };
    }, reason);
    const said = JSON.stringify(seen ?? 'no gallery fixture');
    check(
      seen?.name === label && seen.icon && seen.text === '' && seen.size[0] === seen.size[1],
      `connect forge (${reason}): the header offer is an icon button named "${label}" (${said})`,
    );
    check(
      WHY.test(seen?.tip ?? ''),
      `connect forge (${reason}): its tooltip says why there are no PRs (${said})`,
    );
    check(
      seen?.ink === seen?.iconInk && seen.ink !== seen.linkInk,
      `connect forge (${reason}): the header's offer in icon ink, the details' link in link ink (${said})`,
    );
    if (reason in ADO) {
      check(
        seen?.links.join() === label && seen.popup === null,
        `connect forge (${reason}): the details' line links "${label}", the header's opens no popover (${said})`,
      );
      continue;
    }
    check(
      seen?.noteCode === SIGN_IN && seen.noteCopy && seen.links.includes('Check again'),
      `connect forge (${reason}): the details' line says ${SIGN_IN}, to copy, and links "Check again" (${said})`,
    );
    await popoverChecks({ inPage, check, reason });
  }
}

/** GitHub's header offer opens on a click: why, the command and its copy, "Check again". */
async function popoverChecks({ inPage, check, reason }) {
  const seen = await inPage(async (reason) => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const button = document.querySelector(`[data-gallery-connect-forge="${reason}"] button`);
    button.click();
    await wait(500);
    // The offer's own, by its trigger: the gallery holds other popovers.
    const popOf = () => document.getElementById(button.getAttribute('aria-controls') ?? '');
    const pop = popOf();
    if (!pop) return null;
    const copy = pop.querySelector('button[aria-label="Copy command"]');
    copy?.click();
    await wait(300);
    const copied = !!pop.querySelector('button[aria-label="Copied"]');
    const out = {
      text: pop.textContent,
      name: document.getElementById(pop.getAttribute('aria-labelledby') ?? '')?.textContent ?? '',
      code: pop.querySelector('code')?.textContent ?? null,
      install: [...pop.querySelectorAll('a')].map((a) => a.getAttribute('href')),
      checkAgain: [...pop.querySelectorAll('button')].some((b) => b.textContent === 'Check again'),
      copied,
      expanded: button.getAttribute('aria-expanded'),
    };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(500);
    out.closed = !popOf();
    return out;
  }, reason);
  const said = JSON.stringify(seen ?? 'no popover');
  check(
    seen?.expanded === 'true' && WHY.test(seen.text) && WHY.test(seen.name),
    `connect forge (${reason}): a click opens the offer's popover, saying why, named by it (${said})`,
  );
  check(
    seen?.code === SIGN_IN && seen.copied && seen.checkAgain,
    `connect forge (${reason}): the popover copies ${SIGN_IN} and offers "Check again" (${said})`,
  );
  check(
    reason === 'gh-missing'
      ? seen?.install.includes('https://cli.github.com')
      : seen?.install.length === 0,
    `connect forge (${reason}): it links the CLI's site only when gh is missing (${said})`,
  );
  check(seen?.closed, `connect forge (${reason}): Escape closes the popover (${said})`);
}

/**
 * The fixture's GitHub project (its `gh` signed out): its Pull requests tab
 * says why there are none and offers `gh auth login` and "Check again",
 * which asks gh again and still finds it signed out; then its task's header
 * (`headerChecks`). `signIn` (a fresh run's: it flags the fixture's gh stub
 * signed in) checks the focus hand-off as the offer gives way.
 */
export async function appSignedOutGithubChecks({ inPage, until, check, signIn }) {
  const tab = await until(async () => {
    document.querySelector('[role=treeitem][data-key="p:p2"]')?.click();
    await new Promise((r) => setTimeout(r, 300));
    const prs = [...document.querySelectorAll('[role=tab]')].find((t) =>
      /^Pull requests/.test(t.textContent.trim()),
    );
    if (!prs) return false;
    // A tab switches as the press goes down (tabs.mjs).
    const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' };
    prs.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 }));
    prs.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 1 }));
    prs.dispatchEvent(new PointerEvent('pointerup', o));
    return prs.getAttribute('aria-selected') === 'true';
  });
  if (!check(tab, 'connect forge (app): the GitHub project shows its Pull requests tab')) return;
  // The tab's empty state: what holds its "Check again" and its title.
  const offer = () => {
    const button = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Check again' && !b.closest('[data-radix-popper-content-wrapper]'),
    );
    let state = button?.parentElement;
    while (state && !state.textContent.includes('No pull requests to list')) {
      state = state.parentElement;
    }
    if (!state) return null;
    state.setAttribute('data-smoke-tab-offer', '');
    return {
      why: state.textContent.includes("GitHub CLI, which isn't signed in"),
      code: state.querySelector('code')?.textContent ?? null,
    };
  };
  const shown = await until(offer);
  check(
    shown?.why && shown.code === 'gh auth login',
    `connect forge (app): the tab says gh isn't signed in, with ${SIGN_IN} and "Check again" (${JSON.stringify(shown)})`,
  );
  if (!shown) return;
  const again = await inPage(checkAgainIn, '[data-smoke-tab-offer]');
  const back = await until(offer);
  check(
    again.clicked && again.checking && !again.gone && back?.why && again.status === STILL,
    `connect forge (app): "Check again" says Checking…, keeps the offer while it asks, and still signed out, keeps it and says "${STILL}" (${JSON.stringify({ again, back })})`,
  );
  await headerChecks({ inPage, until, check, signIn });
}

/**
 * In the page: press the "Check again" in `scope` (a selector) and watch it answer: whether it said Checking…, whether the
 * offer (the command) ever went, and where the focus is after.
 */
async function checkAgainIn(scope) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const root = () => document.querySelector(scope);
  const button = () =>
    [...(root()?.querySelectorAll('button') ?? [])].find((b) =>
      /^(Check again|Checking…)$/.test(b.textContent),
    );
  const pressed = button();
  let checking = false;
  let gone = false;
  const watch = new MutationObserver(() => {
    if (button()?.textContent === 'Checking…') checking = true;
    if (!root()?.querySelector('code')) gone = true;
  });
  watch.observe(document.body, { childList: true, subtree: true, characterData: true });
  pressed?.focus();
  pressed?.click();
  await wait(1500);
  watch.disconnect();
  return {
    clicked: !!pressed,
    checking,
    gone,
    label: button()?.textContent ?? null,
    status: root()?.querySelector('[role=status]')?.textContent ?? null,
    focusInside:
      !!root()?.contains(document.activeElement) && document.activeElement !== document.body,
  };
}

/**
 * The GitHub task's header (its checkout off the default branch, gh signed
 * out): the PR slot is "Sign in to GitHub", whose popover stays open through
 * "Check again", the focus inside it, and keeps the offer.
 */
async function headerChecks({ inPage, until, check, signIn }) {
  const opened = await until(async () => {
    document.querySelector('[role=treeitem][data-key="t:t2"]')?.click();
    await new Promise((r) => setTimeout(r, 300));
    const button = document.querySelector('button[aria-label="Sign in to GitHub"]');
    if (!button) return false;
    if (button.getAttribute('aria-expanded') !== 'true') button.click();
    await new Promise((r) => setTimeout(r, 400));
    const pop = document.getElementById(button.getAttribute('aria-controls') ?? '');
    if (!pop) return false;
    pop.setAttribute('data-smoke-offer', '');
    return true;
  });
  if (!check(opened, 'connect forge (app): the GitHub task header offers "Sign in to GitHub"')) {
    return;
  }
  const again = await inPage(checkAgainIn, '[data-smoke-offer]');
  const after = await inPage(() => {
    const button = document.querySelector('button[aria-label="Sign in to GitHub"]');
    return {
      offer: !!button,
      open: button?.getAttribute('aria-expanded') === 'true',
      popover: !!document.querySelector('[data-smoke-offer]'),
    };
  });
  const said = JSON.stringify({ again, after });
  check(
    again.clicked && again.checking && again.label === 'Check again',
    `connect forge (app): the header's "Check again" says Checking… until gh answers (${said})`,
  );
  check(
    !again.gone &&
      after.offer &&
      after.open &&
      after.popover &&
      again.focusInside &&
      again.status === STILL,
    `connect forge (app): still signed out, the popover stays open with the focus inside, the offer kept, and says "${STILL}" (${said})`,
  );
  if (!signIn) {
    console.log(
      'skip  connect forge (app): the focus hand-off on sign-in needs --fresh (its gh stub)',
    );
    await inPage(() =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    );
    return;
  }
  // Signed in in a terminal; then Check again in the open popover.
  signIn();
  await inPage(() =>
    [...document.querySelectorAll('[data-smoke-offer] button')]
      .find((b) => b.textContent === 'Check again')
      ?.click(),
  );
  // The header's PR button (the sidebar's row has a "PR #7" badge too), and
  // the popover's fade may outlast the hand-off: wait for both.
  const handed = await until(
    () =>
      document.activeElement?.getAttribute('aria-label') === 'PR #7' &&
      !document.activeElement.closest('[role=treeitem]') &&
      !document.querySelector('[data-smoke-offer]'),
  );
  const where = await inPage(() => ({
    active: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName,
    offer: !!document.querySelector('[data-smoke-offer]'),
  }));
  check(
    handed,
    `connect forge (app): signed in, Check again gives way to PR #7, which takes the focus (${JSON.stringify(where)})`,
  );
}
