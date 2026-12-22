/** Walking a process listing from parent to child. */

/** Each process's direct children, by its pid. */
export function childIndex(
  rows: readonly { pid: number; ppid: number }[],
): ReadonlyMap<number, readonly number[]> {
  const children = new Map<number, number[]>();
  for (const r of rows) {
    // pid 0/1 parent everything orphaned; a self-parented row would loop.
    if (r.ppid === r.pid) continue;
    const list = children.get(r.ppid);
    if (list) list.push(r.pid);
    else children.set(r.ppid, [r.pid]);
  }
  return children;
}

/** `rootPids` and everything under them, each process after the one it was reached from. One
 *  `isCut` holds for is left out with everything under it. */
export function descend(
  children: ReadonlyMap<number, readonly number[]>,
  rootPids: Iterable<number>,
  isCut: (pid: number) => boolean = () => false,
): Set<number> {
  const out = new Set<number>();
  const stack = [...rootPids];
  while (stack.length > 0) {
    const pid = stack.pop()!;
    if (out.has(pid) || isCut(pid)) continue;
    out.add(pid);
    for (const child of children.get(pid) ?? []) stack.push(child);
  }
  return out;
}
