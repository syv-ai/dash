// Git's merge driver for the baseline (.gitattributes `merge=baseline`;
// `pnpm install` registers it). Two branches that each raised a floor always
// conflict on it, and the right answer is always the higher floor of both.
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

const SECTIONS = { coverage: Math.max };

/** scripts/guard/baseline.json: coverage floors rise; a section a side removed stays removed. */
export function mergeBaseline(base, ours, theirs) {
  const merged = {};
  for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    if (SECTIONS[key]) {
      merged[key] = mergeCounts(base?.[key], ours[key], theirs[key], SECTIONS[key]);
    } else if (
      base?.[key] !== undefined &&
      (ours[key] === undefined || theirs[key] === undefined)
    ) {
      continue; // a side removed it (P11 dropped the lint counts)
    } else if (JSON.stringify(ours[key]) === JSON.stringify(theirs[key])) {
      merged[key] = ours[key];
    } else {
      throw new Error(`"${key}" differs and is not the coverage section`);
    }
  }
  return merged;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [basePath, oursPath, theirsPath] = process.argv.slice(2);
  try {
    const read = (path) => {
      const text = readFileSync(path, 'utf8');
      return text.trim() ? JSON.parse(text) : null; // an empty base: added on both sides
    };
    const merged = mergeBaseline(read(basePath), read(oursPath), read(theirsPath));
    writeFileSync(oursPath, `${JSON.stringify(merged, null, 2)}\n`);
  } catch (error) {
    console.error(`baseline merge: ${error.message}; resolve this one by hand`);
    process.exit(1);
  }
}
