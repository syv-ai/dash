/** Takes secrets out of text Dash shows or hands on. */

/** How a word of a secret's name ends: `authtoken`, `PGPASSWORD`, `key2`. */
const SECRET_WORD =
  /(?:tokens?|secrets?|passwords?|passwd|passphrase|pass|credentials?|cookies?|signature|sig|keys?|auth|authorization)\d*$/;

/** Words that name a secret only by themselves: `pat` ends `compat`, `pwd` ends `OLDPWD`. */
const WHOLE_SECRET_WORDS: ReadonlySet<string> = new Set(['pat', 'pwd']);

/** A name's words, lower-cased: split at `_`, `-`, `.` and a camelCase hump. */
function wordsOf(name: string): string[] {
  return name
    .replace(/([a-z\d])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .split(/[_.-]+/)
    .filter(Boolean);
}

/** Whether a name says its value is a secret, by its last word or by any of them. */
function isSecretName(name: string, where: 'last-word' | 'any-word'): boolean {
  // The shell's working directory.
  if (name === 'PWD') return false;
  const words = wordsOf(name);
  return (where === 'last-word' ? words.slice(-1) : words).some(
    (word) => SECRET_WORD.test(word) || WHOLE_SECRET_WORDS.has(word),
  );
}

/** Where a value goes by a name: `names` (global) finds the name, its group 1, and what stands
 *  between the two; `value` (sticky) reads the value from there. */
interface NamedValue {
  names: RegExp;
  value: RegExp;
  where: 'last-word' | 'any-word';
}

/** `text` with the value of every name that is a secret's masked. The value of any other name is
 *  searched too: a script given to a flag holds flags of its own. */
function maskNamedValues(text: string, { names, value, where }: NamedValue): string {
  let out = '';
  let copied = 0;
  names.lastIndex = 0;
  for (let found = names.exec(text); found; found = names.exec(text)) {
    if (!isSecretName(found[1]!, where)) continue;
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
  where: 'any-word',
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
  where: 'last-word',
};

/** An assignment: a variable of a shell's script (`TOKEN=x run`), one of the environment, or
 *  `-Dapi.token=x`. A `--flag=` and a URL's parameter have their own rules. */
const ASSIGNMENT: NamedValue = {
  names: /(?<![\w.?&-])-?(?!-)([\w.-]+)=/g,
  value: COMMAND_VALUE,
  where: 'any-word',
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
