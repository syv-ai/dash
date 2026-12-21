/**
 * Strip user data from free text before it reaches PostHog (exception
 * messages and stacks). Paths become `<path>`, except frames inside Dash's
 * own bundle, which keep their module path after `app:/`; tokens and email
 * addresses become `<redacted>`. A failed command keeps only its program, and
 * the branch and task names Dash quotes become `<name>`. Pure.
 */
export function scrubText(text: string, opts: { home: string }): string {
  let out = dropCommandLines(text);
  // Greedy to the line's last such quote: a name can hold a quote itself.
  out = out.replace(/\b(branch(?: name:)?|task) (['"]).*\2/gi, '$1 $2<name>$2');
  out = out.replace(/[^\s'"()]+/g, fromAppBundle);
  out = out.replace(/file:\/\/\/[^\s'"()]+/g, '<path>');
  if (opts.home) out = out.split(opts.home).join('~');
  out = out
    .replace(/(?<![\w:])~[\\/][^\s'"()]*/g, '<path>')
    .replace(/(?<![\w:/.])\/[^\s'"():/]+\/[^\s'"()]*/g, '<path>')
    .replace(/\b[A-Za-z]:\\[^\s'"()]*/g, '<path>')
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
