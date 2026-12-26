/**
 * What the lines of Claude Code's screen-reader mode look like. Shapes only:
 * no rule names a panel, so a new panel in a known shape needs no change here.
 * The screens in `__tests__/screens` are what the rules are held to.
 */

/** The message box: `$`, then a no-break space, a space and the draft. */
export const COMPOSER = /^\$(?:[\u00a0 ]{1,2}(.*))?$/;
export const SHELL_MODE = /^! for shell mode$/;

/** Lines the transcript and a turn's progress end in: a panel starts below the last one. */
export const TRANSCRIPT: readonly RegExp[] = [
  /^(you|claude|tool|tool error|thinking|warning): /,
  /^\S+ for (\d+[hms] ?)+· done /,
  /^Waiting for \d+ background agents? to finish$/,
  /^(Waiting|Running)…$/,
  /^Interrupted · /,
];

/** A message to Claude, which starts a turn. */
export const SAID = /^you: /;

/** The first line of a prompt that opens over the conversation. */
export const PROMPT_HEAD: readonly RegExp[] = [
  /^Permission Required: /,
  /^Questions: /,
  /^MCP server “.+” (requests your input|wants to open a URL)$/,
];

/** Lines only an open prompt or panel has, so a message box above them is an old one. */
export const ANSWERABLE: readonly RegExp[] = [
  /^Select with numbers \[/,
  /^Enter y\/n:/,
  /^Enter text for option /,
  /\besc to (close|cancel|go back|save and close)\b/,
];

export const MODE =
  /^(manual mode|plan mode|auto mode|accept edits|bypass permissions) on(?: \(shift\+tab to cycle\))?(?:$| +· )/;
/** What the screen reader is told below the message box: a new mode, how many suggestions there are. */
export const ANNOUNCED = /^\[(?:.+ on|\d+ suggestions?)\]$/;
export const EFFORT = /^effort: /;
export const BUSY = /\besc to interrupt\b/;
export const QUEUED = /^Queued +· /;
export const PROMPT_COMING = /^Waiting for permission…$/;

export const NUMBER_PROMPT =
  /^Select with numbers \[(\d+)-(\d+)\]( \(comma- or space-separated for several\))?\. Then [^:]*:(.*)$/;
export const CONFIRM_PROMPT = /^Enter y\/n: ?(.*)$/;
export const TEXT_PROMPT = /^Text: ?(.*)$/;
/** An entry on its own line; elsewhere the same mark is a quote. */
export const TEXT_ENTRY = /^>(?: (.*))?$/;
export const QUOTE = /^> (.*)$/;

export const NUMBERED = /^(\d+)\. (.*)$/;
export const YES_NO = /^([yn])\. (.*)$/;
export const OPTION_SELECTED = /^(?:\(selected\)|current:) /;
export const OPTION_DISABLED = /^\(disabled\) |, unavailable$/;
export const OPTION_OPENS = /, opens$/;

export const SELECTED = / \(selected\)/;
export const TAB_BODY = /^(.+) tab$/;
export const SEARCH = /^(?:Search: (.*)|type to search|Search .+…)$/;
export const ROW = /^(checked|not checked|on|off|name only|user only): (.*)$/;
export const MORE = /^(\d+) more (above|below)$/;
export const SLIDER = /^(.+): (.+), (\d+) of (\d+)$/;
export const INLINE_SLIDER = /^(.+?) ←\/→ to adjust$/;
/** Two or more labels, two spaces or more apart, one of them perhaps selected. */
export const CHOICE = /^ ?\S+(?: \(selected\))?(?: {2,}\S+(?: \(selected\))?)+$/;

export const FORM_HEAD = /^MCP server “.+” requests your input$/;
export const FIELD = /^([❯ ]) ([^\s:][^:*]*)(\*?):(?: \((collapsed|expanded)\))?(.*)$/;
export const FIELD_OPTION = /^([❯ ]) (\S.*) \((not )?checked\)$/;

const KEY =
  '(?:(?:ctrl|opt|alt|shift|cmd)\\+[^\\s/]+|esc|enter|space|tab|backspace|[↑↓←→]|[a-z?/])';
/** `ctrl+x ctrl+k twice to stop background agents`, `↑/↓ to navigate`. */
export const HINT = new RegExp(`^(${KEY}(?:[/ ]${KEY})*(?: twice)?) to (.+)$`);
export const HINT_SEPARATOR = ' · ';
