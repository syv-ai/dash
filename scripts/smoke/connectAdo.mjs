// The offer to connect Azure DevOps (features/review/ConnectAdo), which the
// task header shows where its PR button would be and the task details under
// "Pull requests", for a project with no connection or a refused one. The
// smoke fixture has no forge, so the gallery's PR section holds both, once per
// reason (`data-gallery-connect-ado="not-configured" | "reconnect"` on the
// header's): cdp.mjs calls this with its page helpers.

const LABEL = { 'not-configured': 'Connect Azure DevOps', reconnect: 'Reconnect Azure DevOps' };

/**
 * The header's offer is an icon button on the PR button's square, named for
 * what it does, in the `icon` ink of any icon button (the gallery's "Open
 * folder"), not the link colour the details' line uses (styling.md), and its
 * tooltip says why there are no PRs.
 */
export async function galleryConnectAdoChecks({ inPage, check }) {
  for (const [reason, label] of Object.entries(LABEL)) {
    const seen = await inPage(async (reason) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const holder = document.querySelector(`[data-gallery-connect-ado="${reason}"]`);
      const button = holder?.querySelector('button');
      const plain = document.querySelector('[data-heard] [aria-label="Open folder"]');
      if (!button || !plain) return null;
      button.scrollIntoView({ block: 'center' });
      const link = holder.parentElement.querySelector('p button, p a');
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
        tip,
        ink: getComputedStyle(button).color,
        iconInk: getComputedStyle(plain).color,
        linkText: link?.textContent ?? null,
        linkInk: link ? getComputedStyle(link).color : null,
      };
    }, reason);
    const said = JSON.stringify(seen ?? 'no gallery fixture');
    check(
      seen?.name === label && seen.icon && seen.text === '' && seen.size[0] === seen.size[1],
      `connect ado (${reason}): the header offer is an icon button named "${label}" (${said})`,
    );
    check(
      seen?.tip.includes("so Dash can't show its pull requests"),
      `connect ado (${reason}): its tooltip says why there are no PRs (${said})`,
    );
    check(
      seen?.ink === seen?.iconInk && seen?.linkText === label && seen.ink !== seen.linkInk,
      `connect ado (${reason}): the header's offer in icon ink, the details' line a link (${said})`,
    );
  }
}
