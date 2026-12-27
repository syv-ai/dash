/** The arguments that say what a tool call is about, the most telling first. */
const TITLE_KEYS = ['command', 'file_path', 'notebook_path', 'pattern', 'query', 'url', 'skill'];

/** What a call is named by, on one line, from its arguments that are text. */
export function callTitle(strings: readonly (readonly [string, string])[]): string {
  const byKey = new Map(strings);
  const title =
    TITLE_KEYS.map((key) => byKey.get(key)).find(Boolean) ??
    byKey.get('description') ??
    strings[0]?.[1] ??
    '';
  return title.trim().split('\n')[0]!.slice(0, 300);
}

const SHELLS = new Set(['Bash', 'PowerShell']);

/** The command a call of a shell runs; undefined for any other call. */
export const shellCommand = (
  tool: string,
  strings: readonly (readonly [string, string])[],
): string | undefined => (SHELLS.has(tool) ? new Map(strings).get('command') : undefined);

const KEY = /\s*[{,]\s*"((?:[^"\\]|\\.)*)"\s*:\s*/y;
/** A text, whose end may still be coming; else a number, true, false or null. */
const VALUE = /"((?:[^"\\]|\\.)*)(?:"|\\?$)|[^\s"[{,}\]]+/y;

/** The arguments that are text in the start of a call's JSON, up to the first that is a list or an object. */
export function textArgumentsSoFar(json: string): [string, string][] {
  const found: [string, string][] = [];
  let at = 0;
  const read = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const match = pattern.exec(json);
    if (match) at = pattern.lastIndex;
    return match;
  };
  for (let key = read(KEY); key; key = read(KEY)) {
    const value = read(VALUE);
    if (!value) break;
    if (value[1] === undefined) continue;
    try {
      found.push([key[1]!, JSON.parse(`"${value[1]}"`) as string]);
    } catch {
      // Cut in the middle of an escape: the next piece has the rest.
    }
  }
  return found;
}
