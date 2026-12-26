/*
 * A shell command laid out for reading: a new line after each `&&` and `;`
 * that joins two commands. Only those at the top: one inside a quote, a
 * heredoc, a substitution, a group, a test or a compound command (`for`, `if`,
 * `case`…) stays, as does one it isn't sure of, so what shows is always the
 * same command.
 */

/** What opens a compound command where a command may start, and what ends it. */
const COMPOUND = new Map([
  ['for', 'done'],
  ['while', 'done'],
  ['until', 'done'],
  ['select', 'done'],
  ['if', 'fi'],
  ['case', 'esac'],
  ['{', '}'],
  ['[[', ']]'],
]);
/** Words a command may start after. */
const LEADS = new Set(['!', 'time', 'do', 'then', 'else', 'elif']);

/** Where the single-quoted text opened at `at` ends; `escapes` for `$'…'`. */
function singleQuoteEnd(command: string, at: number, escapes: boolean): number {
  for (let i = at + 1; i < command.length; i++) {
    if (escapes && command[i] === '\\') i++;
    else if (command[i] === "'") return i + 1;
  }
  return command.length;
}

const HEREDOC = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s'"\\<>;&|()]+))/;

interface Heredoc {
  word: string;
  tabs: boolean;
  /** Where the words that open it end. */
  end: number;
}

function heredocAt(command: string, at: number): Heredoc | null {
  if (!command.startsWith('<<', at) || command[at + 2] === '<') return null;
  const match = HEREDOC.exec(command.slice(at, at + 200));
  if (!match) return null;
  const [all, dash, single, double, bare] = match;
  return { word: single ?? double ?? bare!, tabs: dash === '-', end: at + all.length };
}

/** Where the bodies of the heredocs opened on a line end, the line's own end at `at`. */
function bodiesEnd(command: string, at: number, heredocs: Heredoc[]): number {
  let i = at;
  for (const { word, tabs } of heredocs) {
    for (let ended = false; !ended && i < command.length; ) {
      const next = command.indexOf('\n', i + 1);
      const end = next === -1 ? command.length : next;
      const line = command.slice(i + 1, end);
      ended = (tabs ? line.replace(/^\t+/, '') : line) === word;
      i = end;
    }
  }
  return i;
}

/** Where what opens at `at` ends, `close` past everything nested in it. */
function nestedEnd(command: string, at: number, close: string): number {
  const inQuotes = close === '"';
  let heredocs: Heredoc[] = [];
  let i = at;
  while (i < command.length) {
    const char = command[i]!;
    if (char === close) return i + 1;
    const heredoc = inQuotes ? null : heredocAt(command, i);
    const inner = command.startsWith('$(', i) || command.startsWith('${', i);
    if (char === '\\') i += 2;
    else if (inner) i = nestedEnd(command, i + 2, command[i + 1] === '(' ? ')' : '}');
    else if (char === '`') i = nestedEnd(command, i + 1, '`');
    else if (inQuotes) i++;
    else if (heredoc) {
      heredocs.push(heredoc);
      i = heredoc.end;
    } else if (char === '<') i += command.startsWith('<<<', i) ? 3 : 1;
    else if (char === '\n' && heredocs.length) {
      i = bodiesEnd(command, i, heredocs);
      heredocs = [];
    } else if (char === '"') i = nestedEnd(command, i + 1, '"');
    else if (char === "'") i = singleQuoteEnd(command, i, command[i - 1] === '$');
    else if (char === '(') i = nestedEnd(command, i + 1, ')');
    else i++;
  }
  return command.length;
}

/** A command follows on the same line, not a comment or the line's end. */
const COMMAND_NEXT = /^[ \t]*(?!\\\r?\n)[^\s#]/;

export function breakCommands(command: string): string {
  let out = '';
  let from = 0;
  let i = 0;
  /** A command may start here. */
  let starts = true;
  const open: string[] = [];
  let heredocs: Heredoc[] = [];

  while (i < command.length) {
    const char = command[i]!;

    if (char === '\n') {
      i = heredocs.length ? bodiesEnd(command, i, heredocs) : i;
      heredocs = [];
      starts = true;
      i++;
      continue;
    }
    if (/\s/.test(char)) {
      i++;
      continue;
    }
    if (command.startsWith('\\\n', i)) {
      i += 2;
      continue;
    }
    // A word's start, as every word is read whole below.
    if (char === '#') {
      const end = command.indexOf('\n', i);
      i = end === -1 ? command.length : end;
      continue;
    }
    const operator = /^(?:&&|\|\||;;&?|;&|[;&|])/.exec(command.slice(i, i + 3))?.[0];
    if (operator) {
      i += operator.length;
      starts = true;
      const joins = operator === '&&' || operator === ';';
      if (
        joins &&
        !open.length &&
        !heredocs.length &&
        COMMAND_NEXT.test(command.slice(i, i + 200))
      ) {
        out += `${command.slice(from, i)}\n`;
        while (command[i] === ' ' || command[i] === '\t') i++;
        from = i;
      }
      continue;
    }
    if (char === '(') {
      i = nestedEnd(command, i + 1, ')');
      starts = false;
      continue;
    }
    if (char === ')') {
      // A `case` pattern's end.
      i++;
      starts = true;
      continue;
    }
    if (char === '<' || char === '>') {
      const heredoc = heredocAt(command, i);
      if (heredoc) heredocs.push(heredoc);
      i = heredoc?.end ?? i + (/^(?:<<<|[<>]&|.)/.exec(command.slice(i, i + 3))?.[0].length ?? 1);
      continue;
    }

    const start = i;
    i = wordEnd(command, i);
    const word = command.slice(start, i);
    const end = COMPOUND.get(word);
    if (word === open.at(-1) && (starts || word === ']]')) open.pop();
    // A function's `{` follows its name.
    else if (end && (starts || word === '{')) open.push(end);
    else starts &&= LEADS.has(word);
  }
  return out + command.slice(from);
}

/** Where the word at `at` ends, its quotes and substitutions with it. */
function wordEnd(command: string, at: number): number {
  let i = at;
  while (i < command.length && !/[\s;&|<>()]/.test(command[i]!)) {
    const char = command[i]!;
    if (char === '\\') i += 2;
    else if (char === "'") i = singleQuoteEnd(command, i, command[i - 1] === '$');
    else if (char === '"' || char === '`') i = nestedEnd(command, i + 1, char);
    else if (command.startsWith('$(', i)) i = nestedEnd(command, i + 2, ')');
    else if (command.startsWith('${', i)) i = nestedEnd(command, i + 2, '}');
    else i++;
  }
  return Math.min(i, command.length);
}
