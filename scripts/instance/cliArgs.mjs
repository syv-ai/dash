/**
 * The command line as flags, each with the values after it up to the next
 * flag (`--pairs 3,4 3,2`). A flag outside `known` is refused; pnpm's `--`
 * separator is dropped.
 */
export function cliArgs(known, argv) {
  const byFlag = new Map();
  let current = null;
  for (const arg of argv) {
    if (arg === '--') continue;
    if (arg.startsWith('--')) {
      if (!known.includes(arg)) throw new Error(`unknown flag ${arg} (known: ${known.join(' ')})`);
      current = arg;
      byFlag.set(arg, byFlag.get(arg) ?? []);
    } else if (current) byFlag.get(current).push(arg);
    else throw new Error(`unexpected argument ${arg}`);
  }
  /** The flag's first value, `fallback` without the flag; refuses the flag given no value. */
  const value = (flag, fallback) => {
    if (!byFlag.has(flag)) return fallback;
    const [first] = byFlag.get(flag);
    if (first === undefined) throw new Error(`${flag} needs a value`);
    return first;
  };
  return {
    has: (flag) => byFlag.has(flag),
    list: (flag) => byFlag.get(flag) ?? [],
    value,
    /** The flag's value as a positive integer, `fallback` without the flag; refuses anything else. */
    number: (flag, fallback) => {
      const text = byFlag.get(flag)?.[0];
      if (!byFlag.has(flag)) return fallback;
      if (!/^[1-9]\d*$/.test(text))
        throw new Error(`${flag} takes a positive integer (got ${text ?? 'nothing'})`);
      return Number(text);
    },
  };
}
