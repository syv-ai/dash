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
  // Dash's own code: keep the module path, drop where the app is installed.
  out = out.replace(/(?:file:\/\/)?[^\s'"()]*app\.asar(?:\.unpacked)?[\\/]/g, 'app:/');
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
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<redacted>');
  return out;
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
