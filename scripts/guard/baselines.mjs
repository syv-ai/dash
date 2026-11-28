// What a baseline may do between two revisions: the known boundary violations
// and the lint ratchet counts may only fall; the test count and the coverage
// floors may only rise. P11 shrinks the baselines on purpose, so only a move
// the wrong way fails. ratchet.mjs `baselines` feeds it the merge base and the
// working tree.

/**
 * @param {{ baseline: object, known: unknown[] | null }} base  the merge base's files (null when absent there)
 * @param {{ baseline: object, known: unknown[] | null }} head  the working tree's files
 * @returns {string[]} one line per baseline that moved the wrong way
 */
export function baselineRises(base, head) {
  const problems = [];
  const b = base.baseline ?? {};
  const h = head.baseline ?? {};
  if (base.known && head.known && head.known.length > base.known.length) {
    problems.push(`known boundary violations ${base.known.length} → ${head.known.length}`);
  }
  for (const [name, n] of Object.entries(h.lint ?? {})) {
    const was = b.lint?.[name];
    if (was !== undefined && n > was) problems.push(`lint.${name} ${was} → ${n}`);
  }
  if (b.tests !== undefined && (h.tests ?? 0) < b.tests) {
    problems.push(`tests ${b.tests} → ${h.tests}`);
  }
  for (const [name, floor] of Object.entries(b.coverage ?? {})) {
    const now = h.coverage?.[name];
    if (now === undefined || now < floor) problems.push(`coverage.${name} ${floor} → ${now}`);
  }
  return problems;
}
