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

/**
 * The ref the ratchet compares with: the argument, else `RATCHET_BASE` (CI sets
 * it, since a push to main checks out a local `main` at HEAD itself), else
 * `main`. Null for an all-zero sha: a push with no commit before it.
 * @param {string | undefined} arg
 * @param {Record<string, string | undefined>} env
 * @returns {string | null}
 */
export function ratchetBase(arg, env) {
  const ref = arg || env.RATCHET_BASE || 'main';
  return /^0+$/.test(ref) ? null : ref;
}
