/**
 * An untouched terminal's snapshot is just Dash's idle two-line prompt;
 * replayed under the new shell's own first prompt, it renders a duplicate.
 */

/* eslint-disable no-control-regex -- these regexes intentionally match the
   ESC / BEL bytes of terminal control sequences. */

const CSI_RE = /\[[0-9;?]*[ -/]*[@-~]/g;
const OSC_RE = /\][^]*(?:|\\)/g;
const MISC_ESC_RE = /[()][A-Za-z0-9]|[=>]/g;

/** A bare shell prompt sigil line — the second line of Dash's two-line
 *  `<folder>\n$ ` prompt: `$` (sh/bash), `%` (zsh), `#` (root). */
const PROMPT_SIGIL_RE = /^[$%#]$/;

/** True when the snapshot holds nothing but idle prompt block(s). Without
 *  `promptLabel` (the cwd basename the prompt's first line prints) the folder
 *  line reads as real content. */
export function isPromptOnlySnapshot(data: string, promptLabel?: string): boolean {
  const text = data.replace(OSC_RE, '').replace(CSI_RE, '').replace(MISC_ESC_RE, '');
  const label = promptLabel?.trim();
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\r/g, '').trim())
    .every(
      (line) =>
        line === '' || PROMPT_SIGIL_RE.test(line) || (label !== undefined && line === label),
    );
}
