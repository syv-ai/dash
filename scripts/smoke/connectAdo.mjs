// The offer to connect Azure DevOps (features/review/ConnectAdo), which the
// task header shows where its PR would be and the task details beside "Pull
// requests" for a project with no connection. The smoke fixture has no forge,
// so the gallery's PR section holds both (`data-gallery-connect-ado` on the
// header's): cdp.mjs calls this with its page helpers.

/**
 * The header's offer is a button named for what it does, in neutral ink (not
 * the link colour the details' line uses, styling.md), whose tooltip says why
 * there are no PRs; the details' line links to the same dialog.
 */
export async function galleryConnectAdoChecks({ inPage, check }) {
  const seen = await inPage(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const button = document.querySelector('[data-gallery-connect-ado] button');
    if (!button) return null;
    button.scrollIntoView({ block: 'center' });
    const note = [...document.querySelectorAll('p')].find((p) =>
      p.textContent.startsWith('No Azure DevOps connection'),
    );
    const link = note?.querySelector('button, a');
    const b = button.getBoundingClientRect();
    const at = { clientX: b.left + 4, clientY: b.top + 4, pointerType: 'mouse', bubbles: true };
    button.dispatchEvent(new PointerEvent('pointermove', at));
    // Past the tooltip's hover delay.
    await wait(1300);
    const tipId = button.getAttribute('aria-describedby');
    const tip = (tipId && document.getElementById(tipId)?.textContent) || '';
    button.dispatchEvent(new PointerEvent('pointerleave', { ...at, clientX: b.left - 1 }));
    await wait(300);
    return {
      text: button.textContent,
      tip,
      ink: getComputedStyle(button).color,
      linkText: link?.textContent ?? null,
      linkInk: link ? getComputedStyle(link).color : null,
    };
  });
  const said = JSON.stringify(seen ?? 'no gallery fixture');
  check(
    seen?.text === 'Connect Azure DevOps',
    `connect ado: the header offer is a button (${said})`,
  );
  check(
    seen?.tip.includes('no Azure DevOps connection'),
    `connect ado: its tooltip says why there are no PRs (${said})`,
  );
  check(
    seen?.linkText === 'Connect Azure DevOps' && seen.ink !== seen.linkInk,
    `connect ado: the header's offer is neutral, the details' line a link (${said})`,
  );
}
