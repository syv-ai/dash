export interface ScrubOptions {
  home: string;
  /** The system's error names (`ENOENT`), which can close a message after a path. */
  errorCodes: ReadonlySet<string>;
}

/**
 * Strip user data from free text before it reaches PostHog (exception
 * messages and stacks). Paths become `<path>`, except those inside Dash's
 * own bundle, which keep their module path after `app:/`; tokens and email
 * addresses become `<redacted>`. A failed command keeps only its program, and
 * the branch and task names Dash quotes become `<name>`. A path with spaces is
 * removed whole, at the cost of words that follow it (see `pathEnd`). Pure.
 */
export function scrubText(text: string, { home, errorCodes }: ScrubOptions): string {
  let out = dropCommandLines(text);
  // Greedy to the line's last such quote: a name can hold a quote itself.
  out = out.replace(/\b(branch(?: name:)?|task) (['"]).*\2/gi, '$1 $2<name>$2');
  const starts = pathStart(home);
  out = out.replace(/[^\r\n]+/g, (line) => scrubLine(line, starts, errorCodes));
  out = out
    .replace(
      /\b(?:gh[pousr]_\w{20,}|github_pat_\w{20,}|sk-ant-[\w-]+|xox[abp]-[\w-]+)/g,
      '<redacted>',
    )
    // Each run of address characters once, then its domain if one follows: a
    // search from every character of a long run that has no `@` is quadratic.
    .replace(/[\w.+-]+(@[\w-]+\.[\w.-]+)?/g, (run, domain?: string) =>
      domain ? '<redacted>' : run,
    );
  return out;
}

/** The folder Dash's own code is in, wherever the app is installed. */
const APP_BUNDLE = /(?<![^\\/])app\.asar(?:\.unpacked)?[\\/]+/g;

/** A file of Dash's bundle as `app:/<its module path>`, without where the app is installed; null for any other. */
export function bundleFile(file: string): string | null {
  const last = [...file.matchAll(APP_BUNDLE)].at(-1);
  return last ? `app:/${file.slice(last.index + last[0].length).replace(/\\/g, '/')}` : null;
}

/** What a path starts with; the user's home folder is one more, wherever it stands. */
const PATH_STARTS = [
  String.raw`file:\/\/`,
  String.raw`(?<!\w)~[\\/]`,
  // After a colon too (`cwd:/srv/x`): a web address has a second slash there, which is no folder's name.
  String.raw`(?<![\w/.])\/[^\s'"():/]+\/`,
  // Only an opening quote or parenthesis tells a first folder with a space from a stray slash.
  String.raw`(?<=['"\x60(])\/[^\s'"():/][^'"():/]*\/`,
  // One slash after the colon: two are a web address.
  String.raw`\b[A-Za-z]:(?:\\|\/(?!\/))`,
  // `\\server\`, or with each backslash escaped.
  String.raw`(?<![\w\\])\\{2,4}[^\s'"()\\/]+\\`,
];

function pathStart(home: string): RegExp {
  const literalHome = home.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  return new RegExp([...(home ? [literalHome] : []), ...PATH_STARTS].join('|'), 'g');
}

/** One line without its paths: each file of Dash's bundle as `app:/…`, and what stands between them through `dropPaths`. */
function scrubLine(line: string, starts: RegExp, errorCodes: ReadonlySet<string>): string {
  let out = '';
  let kept = 0;
  for (const bundle of line.matchAll(APP_BUNDLE)) {
    const before = line.slice(kept, bundle.index);
    const install = installStart(before, starts);
    out += `${dropPaths(before.slice(0, install), starts, errorCodes)}${/^['"`(]?/.exec(before.slice(install))![0]}app:/`;
    kept = bundle.index + bundle[0].length;
  }
  return out + dropPaths(line.slice(kept), starts, errorCodes);
}

/**
 * Where the path to Dash's bundle that ends `before` starts, its opening quote
 * or parenthesis included: at the last path that starts as a word of its own,
 * as a folder of the path can follow a space, a quote or a parenthesis
 * (`C:\Program Files (x86)\Dash`), else at the last word.
 */
function installStart(before: string, starts: RegExp): number {
  let start = -1;
  for (const { index } of before.matchAll(starts)) {
    const opening = /(?:^|[\s=:,;[{<>|(])(['"`(]?)$/.exec(
      before.slice(Math.max(0, index - 2), index),
    );
    if (opening) start = index - opening[1]!.length;
  }
  if (start >= 0) return start;
  // A scan, not `[^…]*$`, which is quadratic on a long word before a quote.
  let word = before.length;
  while (word > 0 && !/[\s'"()]/.test(before[word - 1]!)) word--;
  return word;
}

const CLOSING: Record<string, string> = { "'": "'", '"': '"', '`': '`', '(': ')' };

/** Text with each path in it as `<path>`; `starts` is `pathStart`'s. */
function dropPaths(text: string, starts: RegExp, errorCodes: ReadonlySet<string>): string {
  let out = '';
  let kept = 0;
  starts.lastIndex = 0;
  for (let found = starts.exec(text); found; found = starts.exec(text)) {
    const start = found.index;
    out += `${text.slice(kept, start)}<path>`;
    kept = starts.lastIndex = start + pathEnd(text.slice(start), text[start - 1], errorCodes);
  }
  return out + text.slice(kept);
}

/**
 * Where the path that opens `text` ends, `before` being the character ahead of
 * it. A space can be part of a name, so losing words of the message is preferred
 * to keeping words of a path. In quotes or parentheses it ends at the last
 * closing one, as a name can hold one too. Bare, it holds the line's last
 * separator, and the name after that ends at a `: `, at an extension with a
 * position or punctuation after it (a word after one can be the name's own:
 * `acme.io redesign`), or at an error code that ends the line; else it takes the
 * rest of the line.
 */
function pathEnd(text: string, before = '', errorCodes: ReadonlySet<string>): number {
  const closing = CLOSING[before];
  if (closing) {
    // One inside a word is an apostrophe.
    for (let at = text.lastIndexOf(closing); at > 0; at = text.lastIndexOf(closing, at - 1)) {
      if (!/\w/.test(text[at + 1] ?? '')) return at;
    }
  }
  const name = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\')) + 1;
  const rest = text.slice(name).trimEnd();
  const colon = rest.indexOf(': ');
  const lastSpace = rest.lastIndexOf(' ');
  const code = errorCodes.has(rest.slice(lastSpace + 1)) ? lastSpace : -1;
  const stop = [colon, code].find((at) => at >= 0) ?? rest.length;
  const extension = /^.*\.[A-Za-z]\w{0,9}(?::\d+:\d+(?!\w)|(?=[,;'"\x60)\]](?!\w)))/.exec(
    rest.slice(0, stop),
  );
  return name + (extension?.[0].length ?? stop);
}

/**
 * execFile's message is the whole command line, then its stderr: branch and
 * repo names can sit anywhere in either, so both go, up to the stack, and the
 * program alone stays.
 */
function dropCommandLines(text: string): string {
  const failed = /Command failed: (\S*)/g;
  let out = '';
  let kept = 0;
  for (let m = failed.exec(text); m; m = failed.exec(text)) {
    const program = m[1]!;
    out += `${text.slice(kept, m.index)}Command failed: ${/^[\w.-]+$/.test(program) ? program : '<command>'}`;
    kept = failed.lastIndex = stackStart(text, failed.lastIndex);
  }
  return out + text.slice(kept);
}

/**
 * Where the first stack frame (a newline, whitespace, `at `) begins at or
 * after `from`, else the text's end. A scan, not a lookahead regex: stderr can
 * hold long whitespace runs, which a `\n\s+at ` lookahead rescans from every
 * newline in them.
 */
function stackStart(text: string, from: number): number {
  const run = /\s*/y;
  for (let nl = text.indexOf('\n', from); nl !== -1; ) {
    run.lastIndex = nl + 1;
    run.test(text);
    if (run.lastIndex > nl + 1 && text.startsWith('at ', run.lastIndex)) return nl;
    // Any newline inside this run ends at the same place, so it can't start a frame either.
    nl = text.indexOf('\n', run.lastIndex);
  }
  return text.length;
}
