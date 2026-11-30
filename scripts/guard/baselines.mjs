// What the baseline may do between two revisions: the coverage floors may only
// rise. ratchet.mjs feeds it the merge base and the working tree.

/**
 * @param {object | null} base  the merge base's baseline.json (null when absent there)
 * @param {object} head  the working tree's
 * @returns {string[]} one line per floor that fell
 */
export function baselineRises(base, head) {
  const problems = [];
  for (const [name, floor] of Object.entries(base?.coverage ?? {})) {
    const now = head.coverage?.[name];
    if (now === undefined || now < floor) problems.push(`coverage.${name} ${floor} → ${now}`);
  }
  return problems;
}
