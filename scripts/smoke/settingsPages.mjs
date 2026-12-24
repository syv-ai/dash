/**
 * Every Settings page, with the dialog open: its content stays inside its
 * column, and the dialog ends at the column's inset, with no blank band
 * beside the content.
 */
export async function settingsPageChecks({ inPage, check }) {
  const pages = await inPage(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const dialog = document.querySelector('[role=dialog]');
    const nav = dialog?.querySelector('nav');
    if (!nav) return null;
    // It scales in: measured on the way, its band is off.
    await Promise.all(dialog.getAnimations().map((a) => a.finished));
    const out = [];
    for (const row of nav.querySelectorAll('button')) {
      row.click();
      await frame();
      await frame();
      const scroller = nav.nextElementSibling?.lastElementChild;
      const content = scroller?.firstElementChild;
      if (!scroller || !content) return null;
      const right = content.getBoundingClientRect().right;
      const overflowing = [...content.querySelectorAll('*')]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.right > right + 1;
        })
        .map((el) => el.textContent?.trim().slice(0, 40) || el.tagName);
      const inset = parseFloat(getComputedStyle(scroller).paddingRight);
      const scrollbar = scroller.offsetWidth - scroller.clientWidth;
      out.push({
        page: row.textContent?.trim(),
        dialog: Math.round(dialog.getBoundingClientRect().width),
        content: Math.round(content.getBoundingClientRect().width),
        band: Math.round(dialog.getBoundingClientRect().right - right - inset - scrollbar),
        scrolls: scroller.scrollWidth > scroller.clientWidth,
        overflowing,
      });
    }
    return out;
  });
  if (!check(pages?.length, 'settings: the dialog lists its pages')) return;
  console.log(`      settings: ${pages[0].dialog}px dialog, ${pages[0].content}px content`);
  const misfits = pages.filter((p) => p.overflowing.length || p.scrolls);
  check(
    !misfits.length,
    `settings: every page fits its column (${JSON.stringify(misfits.length ? misfits : pages.map((p) => p.page))})`,
  );
  const banded = pages.filter((p) => Math.abs(p.band) > 1);
  check(
    !banded.length,
    `settings: the dialog ends at its content's inset on every page (${JSON.stringify(banded.map(({ page, band }) => ({ page, band })))})`,
  );
}
