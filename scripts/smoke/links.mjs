// Links from the app's own UI reach main's link opener (links plan §8): a
// toast's link, the kind main raises, is clicked in the app. The fixture runs
// with DASH_LINKS_DRY_RUN=1, so an https link opens nothing and says nothing,
// and `dash-smoke:` names "Smoke App" in its confirm. The settings it adds
// `dash-smoke` to are put back.

const CONFIRM = 'Open in Smoke App?';
/** What the link flow says when a link didn't open (features/links/openLink.ts). */
const REFUSALS = ["Couldn't open the link", "Dash doesn't open", 'Dash never opens', "isn't one"];

/** Raises a toast as main does, with a link action labelled `label`, and clicks that action. */
async function clickToastLink(label, url) {
  const { toast } = await import('/platform/index.ts');
  toast.fromMain({
    kind: 'info',
    title: `Smoke: ${label}`,
    action: { type: 'openUrl', label, url },
  });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 20; i++) {
    const button = [...document.querySelectorAll('button')].find(
      (b) => b.innerText.trim() === label,
    );
    if (button) {
      button.click();
      return true;
    }
    await wait(100);
  }
  return false;
}

/**
 * @param {object} t the smoke run's helpers
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.until
 * @param {(ok: unknown, what: string) => boolean} t.check
 */
export async function appLinkChecks({ inPage, until, check }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const said = (v) => JSON.stringify(v);
  const before = await inPage(async () => {
    const { useSettings } = await import('/state/settings/index.ts');
    const links = useSettings.getState().links;
    useSettings.getState().setLinks({ ...links, schemes: [...links.schemes, 'dash-smoke'] });
    return links;
  });
  // The settings push reaches main over IPC; give it a moment before a link needs it.
  await sleep(300);

  try {
    const clicked = await inPage(clickToastLink, 'Smoke web link', 'https://example.com/smoke');
    await sleep(800);
    const quiet = await inPage(
      (refusals) => ({
        dialog: Boolean(document.querySelector('[role=alertdialog]')),
        refusal: refusals.find((r) => document.body.innerText.includes(r)) ?? null,
      }),
      REFUSALS,
    );
    check(
      clicked && !quiet.dialog && !quiet.refusal,
      `links: a toast's https link opens through the opener with no confirm or refusal (${said({ clicked, ...quiet })})`,
    );

    const asked =
      (await inPage(clickToastLink, 'Smoke app link', 'dash-smoke://smoke')) &&
      (await until(
        (title) =>
          [...document.querySelectorAll('[role=alertdialog]')].some((d) =>
            d.innerText.includes(title),
          ),
        CONFIRM,
      ));
    check(asked, `links: a toast's dash-smoke: link asks "${CONFIRM}"`);
    await inPage(() =>
      [...document.querySelectorAll('[role=alertdialog] button')]
        .find((b) => b.innerText.trim() === 'Cancel')
        ?.click(),
    );
    check(
      await until(() => !document.querySelector('[role=alertdialog]')),
      'links: Cancel closes the link confirm',
    );
  } finally {
    await inPage(async (links) => {
      const { useSettings } = await import('/state/settings/index.ts');
      useSettings.getState().setLinks(links);
    }, before);
  }
}
