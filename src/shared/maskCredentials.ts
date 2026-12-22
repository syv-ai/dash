/** Takes secrets out of text Dash shows or hands on. */

/** What a URL parameter that carries a secret is named for, anywhere in its name. `pat` only as a
 *  word of its own: it is inside `path` and `compat`. */
const SECRET_IN_PARAM =
  /token|signature|sig|secret|password|passwd|key|auth|credentials?|(?<![a-z])pat(?![a-z])/i;

/** How a word of a secret's name ends, in a flag and in an assignment alike: `authtoken`, `key2`. */
const SECRET_WORD =
  /(?:token|secrets?|passwords?|passwd|passphrase|credentials?|cookies?|signature|sig|key|auth|authorization)\d*$/;
/** Words that name a secret in a flag only by themselves: `pat` ends `compat`, `pass` ends `bypass`. */
const SECRET_FLAG_WORD = /^(?:pat|pass)\d*$/;
/** The same in an assignment, where words run together (`SECRETKEYBASE`, `TOKENVALUE`, `SIGV4`), so
 *  it is looked for anywhere in one, but for the words that only hold its letters (`KEYBOARD`,
 *  `AUTHOR`, `GIT_ASKPASS`). `pwd` is a password there (`MYSQL_PWD`), and `PGPASS` is one word. */
const SECRET_VARIABLE_WORD = new RegExp(
  [
    '^(?:pat|pwd)\\d*$',
    '(?<!ask|by|com)pass\\d*$',
    'token(?!izer)',
    'secret|password|passwd|passphrase|credential|signature',
    'key(?!board|chain|cloak|frame|map|note|pad|patch|ring|stone|word)',
    'auth(?!or(?!i[sz]))',
    'sig(?:v?\\d|code|hash|key|value)',
  ].join('|'),
);

/** A name's words, lower-cased: split at `_`, `-` and `.`, and again at a camelCase hump
 *  (`passWord` is one word, `apiKey` two). */
function wordsOf(name: string): { whole: string[]; humps: string[] } {
  const split = (text: string) =>
    text
      .toLowerCase()
      .split(/[_.-]+/)
      .filter(Boolean);
  const humps = name.replace(/([a-z\d])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2');
  return { whole: split(name), humps: split(humps) };
}

/** Whether a flag's last word says its value is a secret. */
function isSecretFlag(name: string): boolean {
  const { whole, humps } = wordsOf(name);
  return [...whole.slice(-1), ...humps.slice(-1)].some(
    (word) => SECRET_WORD.test(word) || SECRET_FLAG_WORD.test(word),
  );
}

/** Whether any word of a variable's name says its value is a secret. */
function isSecretVariable(name: string, valueStart: string): boolean {
  // The shell's working directory, unless it holds no path (`UID=sa;PWD=x`).
  if (/^pwd$/i.test(name)) return !/^["']?\//.test(valueStart);
  const { whole, humps } = wordsOf(name);
  return [...whole, ...humps].some(
    (word) => SECRET_WORD.test(word) || SECRET_VARIABLE_WORD.test(word),
  );
}

/** Where a value goes by a name: `names` (global) finds the name, its group 1, and what stands
 *  between the two; `value` (sticky) reads the value from there. */
interface NamedValue {
  names: RegExp;
  value: RegExp;
  /** By the name and the value's first two characters: reading every value whole is quadratic. */
  isSecret(name: string, valueStart: string): boolean;
}

/** `text` with the value of every name that is a secret's masked. The value of any other name is
 *  searched too: a script given to a flag holds flags of its own. */
function maskNamedValues(text: string, { names, value, isSecret }: NamedValue): string {
  let out = '';
  let copied = 0;
  names.lastIndex = 0;
  for (let found = names.exec(text); found; found = names.exec(text)) {
    if (!isSecret(found[1]!, text.slice(names.lastIndex, names.lastIndex + 2))) continue;
    value.lastIndex = names.lastIndex;
    if (!value.test(text)) continue;
    out += `${text.slice(copied, names.lastIndex)}***`;
    copied = value.lastIndex;
    names.lastIndex = copied;
  }
  return out + text.slice(copied);
}

/** A query parameter: a token, a signature, a key. */
const URL_PARAM: NamedValue = {
  names: /[?&]([\w.-]+)=/g,
  value: /[^&\s'"#]*/y,
  isSecret: (name) => SECRET_IN_PARAM.test(name),
};

/** `text` with its URLs' credentials masked: the user info up to the last `@`
 *  before the host (an unencoded `@` in a password included), and a token-like
 *  query parameter's value. */
function maskUrlCredentials(text: string): string {
  return maskNamedValues(text.replace(/(?<!\w)(\w+:\/\/)[^\s/]*@/g, '$1***@'), URL_PARAM);
}

/** Git's output with the credentials of every remote in it masked: its URLs', and
 *  an scp-style `user@host:`'s user. */
export function maskCredentials(text: string): string {
  return maskUrlCredentials(text).replace(/(^|[\s'"(])[^\s@'"(/]+@([\w.-]+):/g, '$1***@$2:');
}

const HTTP_CREDENTIAL = /\b([Bb]earer|Basic)\s+[^\s'"]+/g;

/** A quoted value, or a word after an HTTP scheme or alone. */
const COMMAND_VALUE = /"[^"]*"|'[^']*'|(?:(?:bearer|basic)\s+)?\S+/iy;

/** A flag (`--api-key x`, `--githubToken=x`), but for `--no-…`. */
const FLAG: NamedValue = {
  names: /(?<![\w.-])--(?!no-)([\w.-]+)(?:=|\s+(?!--))/gi,
  value: COMMAND_VALUE,
  isSecret: isSecretFlag,
};

/** An assignment: a variable of a shell's script (`TOKEN=x run`), one of the environment, or
 *  `-Dapi.token=x`. A `--flag=` and a URL's parameter have their own rules. macOS's `ps` prints
 *  a newline as `\012`, which is no part of the name after it. */
const ASSIGNMENT: NamedValue = {
  names: /(?:(?<=\\[0-7]{3})|(?<![\w.?&-])(?!(?<=\\)[0-7]{3}))-?(?!-)([\w.-]+)=/g,
  value: COMMAND_VALUE,
  isSecret: isSecretVariable,
};

/**
 * A command line, as `ps` prints it, with the secrets it is known to carry
 * masked: the value of a flag or an assignment named for one, a Bearer or Basic
 * credential, and its URLs' credentials. macOS's `ps` prints the environment after the
 * command of a process that rewrote its title, so a line can hold every variable
 * it was started with. `ps` drops the quotes round an argument, so a value of
 * several words is masked only to its first.
 */
export function maskCommandSecrets(command: string): string {
  const flags = maskNamedValues(command.replace(HTTP_CREDENTIAL, '$1 ***'), FLAG);
  return maskUrlCredentials(maskNamedValues(flags, ASSIGNMENT));
}
