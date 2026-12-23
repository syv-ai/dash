/**
 * Strip user data from free text before it reaches PostHog (exception
 * messages and stacks). Paths become `<path>`, except frames inside Dash's
 * own bundle, which keep their module path after `app:/`; tokens and email
 * addresses become `<redacted>`. A failed command keeps only its program, and
 * the branch and task names Dash quotes become `<name>`. A path with spaces is
 * removed whole, at the cost of words that follow it (see `pathEnd`). Pure.
 */
export function scrubText(text: string, opts: { home: string }): string {
  let out = dropCommandLines(text);
  // Greedy to the line's last such quote: a name can hold a quote itself.
  out = out.replace(/\b(branch(?: name:)?|task) (['"]).*\2/gi, '$1 $2<name>$2');
  out = out.replace(/[^\s'"()]+/g, fromAppBundle);
  const starts = pathStart(opts.home);
  out = out.replace(/[^\r\n]+/g, (line) => dropPaths(line, starts));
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

/**
 * Dash's own code keeps its module path: a token through its last
 * `app.asar[.unpacked]/` becomes `app:/`, dropping where the app is installed.
 * Per token, not as one regex: a search from every character of a long token
 * is quadratic.
 */
function fromAppBundle(token: string): string {
  let end = -1;
  for (const m of token.matchAll(/app\.asar(?:\.unpacked)?[\\/]/g)) end = m.index + m[0].length;
  return end < 0 ? token : `app:/${token.slice(end)}`;
}

/** What a path starts with; the user's home folder is one more, wherever it stands. */
const PATH_STARTS = [
  String.raw`file:\/\/`,
  String.raw`(?<![\w:])~[\\/]`,
  String.raw`(?<![\w:/.])\/[^\s'"():/]+\/`,
  // Only an opening quote or parenthesis tells a first folder with a space from a stray slash.
  String.raw`(?<=['"\x60(])\/[^\s'"():/][^'"():/]*\/`,
  // One slash after the colon: two are a web address.
  String.raw`\b[A-Za-z]:(?:\\|\/(?!\/))`,
  // `\\server\`, or with each backslash escaped.
  String.raw`(?<![\w:\\])\\{2,4}[^\s'"()\\/]+\\`,
];

function pathStart(home: string): RegExp {
  const literalHome = home.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  return new RegExp([...(home ? [literalHome] : []), ...PATH_STARTS].join('|'), 'g');
}

const CLOSING: Record<string, string> = { "'": "'", '"': '"', '`': '`', '(': ')' };

/** One line with each path in it as `<path>`; `starts` is `pathStart`'s. */
function dropPaths(line: string, starts: RegExp): string {
  let out = '';
  let kept = 0;
  starts.lastIndex = 0;
  for (let found = starts.exec(line); found; found = starts.exec(line)) {
    const start = found.index;
    out += line.slice(kept, start);
    // The words before a bundle file's `app:/` are where Dash is installed, in a folder with a space.
    const bundle = line.indexOf(' app:/', start);
    if (bundle === -1) {
      kept = start + pathEnd(line.slice(start), line[start - 1]);
      out += '<path>';
    } else {
      kept = bundle + 1;
    }
    starts.lastIndex = kept;
  }
  return out + line.slice(kept);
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
function pathEnd(text: string, before = ''): number {
  const closing = CLOSING[before];
  if (closing) {
    // One inside a word is an apostrophe.
    for (let at = text.lastIndexOf(closing); at > 0; at = text.lastIndexOf(closing, at - 1)) {
      if (!/\w/.test(text[at + 1] ?? '')) return at;
    }
  }
  const name = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\')) + 1;
  const rest = text.slice(name);
  const stop = /: |\sE[A-Z]{3,}$/.exec(rest)?.index ?? rest.length;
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
