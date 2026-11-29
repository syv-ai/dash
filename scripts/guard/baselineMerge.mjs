// Git's merge driver for the baselines (.gitattributes `merge=baseline`;
// `pnpm install` registers it). Two branches that each lowered a ratchet or
// raised a floor always conflict on these files, and the right answer is
// always the strictest of both: the lower lint count, the higher coverage
// floor, only the known boundary violations both sides still have.
//
//   node scripts/guard/baselineMerge.mjs <base> <ours> <theirs>   (git's %O %A %B)
//
// Writes the merge to <ours>. Exits 1, leaving the conflict to you, when a
// file is not JSON or a section it does not know differs between the sides.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Each key of `ours` and `theirs` (ours' order first): `better` of the two
 * where both have it; where one side has it, kept if the other added nothing
 * to drop (the base lacks it), dropped if the other side removed it.
 */
function mergeCounts(base = {}, ours = {}, theirs = {}, better) {
  const merged = {};
  for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    const [o, t] = [ours[key], theirs[key]];
    if (o !== undefined && t !== undefined) merged[key] = better(o, t);
    else if (base[key] === undefined) merged[key] = o ?? t;
  }
  return merged;
}

const SECTIONS = { coverage: Math.max, lint: Math.min };

/** scripts/guard/baseline.json: coverage floors rise, lint counts fall. */
export function mergeBaseline(base, ours, theirs) {
  const merged = {};
  for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    if (SECTIONS[key]) {
      merged[key] = mergeCounts(base?.[key], ours[key], theirs[key], SECTIONS[key]);
    } else if (JSON.stringify(ours[key]) === JSON.stringify(theirs[key])) {
      merged[key] = ours[key];
    } else {
      throw new Error(`"${key}" differs and is not a coverage or lint section`);
    }
  }
  return merged;
}

/** .dependency-cruiser-known-violations.json: what a side fixed stays fixed; what a side added stays. */
export function mergeKnown(base, ours, theirs) {
  const key = (item) => JSON.stringify(item);
  const [inBase, inOurs, inTheirs] = [base ?? [], ours, theirs].map(
    (list) => new Set(list.map(key)),
  );
  return [
    ...ours.filter((item) => inTheirs.has(key(item)) || !inBase.has(key(item))),
    ...theirs.filter((item) => !inOurs.has(key(item)) && !inBase.has(key(item))),
  ];
}

/** Either file, by its shape: the violations are a list, the baseline an object. */
export function mergeBaselines(base, ours, theirs) {
  if (Array.isArray(ours) && Array.isArray(theirs)) return mergeKnown(base, ours, theirs);
  return mergeBaseline(base, ours, theirs);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [basePath, oursPath, theirsPath] = process.argv.slice(2);
  try {
    const read = (path) => {
      const text = readFileSync(path, 'utf8');
      return text.trim() ? JSON.parse(text) : null; // an empty base: added on both sides
    };
    const merged = mergeBaselines(read(basePath), read(oursPath), read(theirsPath));
    writeFileSync(oursPath, `${JSON.stringify(merged, null, 2)}\n`);
  } catch (error) {
    console.error(`baseline merge: ${error.message}; resolve this one by hand`);
    process.exit(1);
  }
}
