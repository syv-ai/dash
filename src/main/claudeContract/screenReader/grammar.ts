/**
 * What the lines of Claude Code's screen-reader mode look like. Shapes only:
 * no rule names a panel, so a new panel in a known shape needs no change here.
 * The screens in `__tests__/screens` are what the rules are held to.
 */

/**
 * What `claude attach` writes above the session's screen, and alone until that
 * is drawn (more where it wakes the session); and a terminal's focus reports, which a session that is still
 * starting doesn't take yet and its terminal echoes.
 */
export const ATTACHING: readonly RegExp[] = [
  /^\s*Attaching…$/,
  /^Starting background service…$/,
  /^Waking session [0-9a-f]+…$/,
  /\[Screen Reader Mode: on\b.*\]$/,
  /^(\^\[\[[IO])+$/,
];

/**
 * The message box as the terminal's own look draws it, a rule and then its mark:
 * what a session restarted into this mode shows until it has drawn anew.
 */
export const OLD_LOOK = { rule: /^─{20,}/, box: /^❯/ };

/** What a session writes as it ends, below the message box: from there on nothing is in the box. */
export const ENDED = /^Resume this session with:$/;

/** The message box: `$`, then a no-break space, a space and the draft. */
export const COMPOSER = /^\$(?:[\u00a0 ]{1,2}(.*))?$/;
export const SHELL_MODE = /^! for shell mode$/;

/** The end of a turn, on a line of its own. */
export const TURN_OVER = /^\S+ for (\d+[hms] ?)+· done /;

/** Lines the transcript and a turn's progress end in: a panel starts below the last one. */
export const TRANSCRIPT: readonly RegExp[] = [
  /^(you|claude|tool|tool error|thinking|warning): /,
  TURN_OVER,
  /^Waiting for \d+ background agents? to finish$/,
  /^(Waiting|Running)…$/,
  /^Interrupted · /,
];

/** A tool's call; what it printed follows, in lines of any shape. */
export const CALLED = /^tool: /;

/** A message to Claude, which starts a turn. */
export const SAID = /^you: /;

/** The first line of a prompt for a permission. */
export const LEAVE_HEAD = /^Permission Required: /;
/** That of one over a plan or what an MCP tool is given: Claude's own lines, with no mark before them. */
export const UNMARKED_HEAD = /^Permission Required: (?:Tool use|Ready to code\?)$/;
/** The first line of a prompt that little else on screen begins with. */
export const OWN_HEAD: readonly RegExp[] = [
  LEAVE_HEAD,
  /^MCP server “.+” (requests your input|wants to open a URL)$/,
];
/** The first line of a prompt that opens over the conversation. */
export const PROMPT_HEAD: readonly RegExp[] = [...OWN_HEAD, /^Questions?: /];

/** Lines only an open prompt or panel has, so a message box above them is an old one. */
export const ANSWERABLE: readonly RegExp[] = [
  /^Select with numbers \[/,
  /^Enter y\/n:/,
  /^Enter text for option /,
  /\besc to (close|cancel|go back|save and close)\b/,
];

/** A command as it was sent, which heads the view it opened. */
export const COMMAND_HEAD = /^\/[\w.:-]+(?: |$)/;
/** The chat `/btw` opens for an account that has side chats; for others its view has the command's head. */
export const CHAT_HEAD = /^Side chat: /;
/**
 * The line under the head of `/rewind`, the one command the transcript doesn't
 * name above its panel: what the last command printed stands there.
 */
export const REWIND_INTRO = /^Restore the code and\/or conversation to the point before/;
/** The first line of a view that is drawn over the message box, which stays below it yet takes no key. */
export const VIEW_HEAD: readonly RegExp[] = [COMMAND_HEAD, CHAT_HEAD];
/** What a turn that runs says last, the first in a word that changes: a view with no head of its own (`/tasks`) starts below. */
export const SPINNER = /^\p{Lu}[\p{L}-]+…(?=$| )/u;
export const TIP = /^Tip: /;
/** The chat's own line, where the next question is typed; a long one goes on over the next lines, up to its mark. */
export const CHAT_ENTRY = /^Side question:(.*)⏎$/;
export const CHAT_ENTRY_HEAD = /^Side question:/;
export const CHAT_ENTRY_END = /⏎$/;
export const CHAT_ASKED = /^You: (.*)$/;
export const CHAT_ANSWERED = /^Claude: (.*)$/;
export const CHAT_ANSWERING = /^Answering…$/;
/** What stands in an answer's place where none came. */
export const CHAT_UNANSWERED = /^(?:Stopped this answer\.|No answer\b.*)$/;
/** A button for the mouse, the chat's last line. */
export const CHAT_END = /^close panel$/;
/** Such a view while its answer is still to come. */
export const ASKED = /^\/[\w.:-]+ \S/;

export const MODE =
  /^(manual mode|plan mode|auto mode|accept edits|bypass permissions) on(?: \(shift\+tab to cycle\))?(?:$| +· )/;
/** What the screen reader is told below the message box: a new mode, how many suggestions there are. */
export const ANNOUNCED = /^\[(?:.+ on|\d+ suggestions?)\]$/;
export const EFFORT = /^effort: /;
export const BUSY = /\besc to interrupt\b/;
export const QUEUED = /^Queued +· /;
export const PROMPT_COMING = /^Waiting for permission…$/;
/** Stands where a prompt says how to answer it while the message box has text, which takes the keys. */
export const BEHIND_TEXT = /^Send or clear your message to answer\b/;

/** Stands in the place of that line where a list is empty. */
export const NOTHING_TO_SELECT = /^Nothing to select\. /;
export const NUMBER_PROMPT =
  /^Select with numbers \[(\d+)-(\d+)\]( \(comma- or space-separated for several\))?\. Then [^:]*:(.*)$/;
export const CONFIRM_PROMPT = /^Enter y\/n: ?(.*)$/;
export const TEXT_PROMPT = /^Text: ?(.*)$/;
/** An entry on its own line; elsewhere the same mark is a quote. */
export const TEXT_ENTRY = /^>(?: (.*))?$/;
/** An entry with nothing in it, which the cursor may not be on yet as the panel opens. */
export const EMPTY_ENTRY = /^>$/;
/** All that a panel says while it reads or saves something. */
export const PASSING = /^\p{Lu}[\p{L} ]{2,30}…$/u;
export const QUOTE = /^> (.*)$/;
/** A line of the change a prompt asks about, by its number: ` 12 + word`, ` 12   word` for one that stays. */
export const DIFF_LINE = /^ *\d+(?: ([-+ ])(?: (.*))?)?$/;
/** The first of them; an option has a dot after its number. */
export const DIFF_START = /^ +\d+(?: |$)/;
/** The rest of one that took more than a line, from the space it was broken at. */
export const DIFF_GOES_ON = /^ +([-+ ]) ( \S.*)$/;
/** A prompt for a new file, whose lines have a number and no sign: ` 1 word`. */
export const NEW_FILE = /^Permission Required: Create /;
export const NEW_LINE = /^ *\d+(?: (.*))?$/;

export const NUMBERED = /^(\d+)\. (.*)$/;
export const YES_NO = /^([yn])\. (.*)$/;
export const OPTION_SELECTED = /^(?:\(selected\)|current:) /;
export const OPTION_DISABLED = /^\(disabled\) |, unavailable$/;
/** What a row in a list says after its name: ", private · 11h ago". */
export const OPTION_DETAIL = /, ([^,·—]+ · (?:just now|\d+ ?\p{L}+ ago))$/u;
/** A mark before a row's name, which says nothing. */
export const OPTION_MARK = /^⧉ /;
export const OPTION_OPENS = /, opens$/;
/** A setting and its value: "Auto-compact, on". */
export const SETTING = /^([^,]+), (.+)$/;

export const SELECTED = / \(selected\)/;
export const TAB_BODY = /^(.+) tab$/;
export const SEARCH = /^(?:Search: (.*)|type to search|Search .+…)$/;
export const ROW = /^(checked|not checked|on|off|name only|user only): (.*)$/;
/**
 * A row of a list that groups its rows under headings (`/plugin`'s installed
 * items): its state or mark, its name, and what is said of it, which starts with
 * a capital or a `/`. A heading starts with a capital itself.
 */
export const GROUPED_ROW = /^([^\p{Lu}\s]\S*) (?:└ )?(\S+(?: [^\p{Lu}/\s]\S*)*)(?: (.+))?$/u;
/** The rest of a row that took more than a line. */
export const ROW_GOES_ON = /^\p{Ll}/u;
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
/** Stands after a panel's hints, though the key is not the panel's. */
export const ELSEWHERE = /^← for agents$/;
