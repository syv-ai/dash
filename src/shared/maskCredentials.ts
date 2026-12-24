/** Takes secrets out of text Dash shows or hands on. */

/** How a password's short name ends a word that runs on from another (`userpass`, `dbpwd`), but for
 *  the words that only end in its letters (`bypass`, `compass`, `lowpass`, `GIT_ASKPASS`). */
const SHORT_PASSWORD = '(?:(?<!ask|by|com|multi|low|high)pass|pwd)';

/** What a URL parameter that carries a secret is named for, anywhere in its name. `pat` only as a
 *  word of its own, and `pass` and `pwd` only as a word's end: `path` and `passive` hold them. */
const SECRET_IN_PARAM = new RegExp(
  `token|signature|sig|secret|password|passwd|passphrase|key|auth|credentials?|(?:(?<![a-z])pat|${SHORT_PASSWORD})(?![a-z])`,
  'i',
);

/** How a word of a secret's name ends, in a flag and in an assignment alike: `authtoken`, `key2`. */
const SECRET_WORD =
  /(?:token|secrets?|passwords?|passwd|passphrase|credentials?|cookies?|signature|sig|key|auth|authorization)\d*$/;
/** The short names of a secret in a flag or a header. `pat` only by itself: it ends `compat`. */
const SECRET_FLAG_WORD = new RegExp(`(?:^pat|${SHORT_PASSWORD})\\d*$`);
/** The same in an assignment, where words run together (`SECRETKEYBASE`, `TOKENVALUE`, `SIGV4`), so
 *  it is looked for anywhere in one, but for the words that only hold its letters (`KEYBOARD`,
 *  `AUTHOR`). */
const SECRET_VARIABLE_WORD = new RegExp(
  [
    `(?:^pat|${SHORT_PASSWORD})\\d*$`,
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

/** Whether `name` is the shell's working directory, or the one before: `pwd` or `oldpwd` alone,
 *  unless its value starts as no path (`UID=sa;PWD=x`). */
function isWorkingDirectory(name: string, valueStart: string): boolean {
  return /^(?:old)?pwd$/i.test(name) && /^["']?(?:(?:~|\.\.?)?[\\/]|[a-z]:[\\/])/i.test(valueStart);
}

/** Whether a flag's or a header's last word says its value is a secret. */
function isSecretFlag(name: string, valueStart: string): boolean {
  if (isWorkingDirectory(name, valueStart)) return false;
  const { whole, humps } = wordsOf(name);
  return [...whole.slice(-1), ...humps.slice(-1)].some(
    (word) => SECRET_WORD.test(word) || SECRET_FLAG_WORD.test(word),
  );
}

/** Whether any word of a variable's name says its value is a secret. */
function isSecretVariable(name: string, valueStart: string): boolean {
  if (isWorkingDirectory(name, valueStart)) return false;
  const { whole, humps } = wordsOf(name);
  return [...whole, ...humps].some(
    (word) => SECRET_WORD.test(word) || SECRET_VARIABLE_WORD.test(word),
  );
}

/** Where a value goes by a name: `names` (global) finds the name, its group 1, and what stands
 *  between the two; `valueOf` gives the (sticky) pattern that reads the value from there, by the
 *  name and what escapes the value's quotes, the group 2 of a `names` that has one. */
interface NamedValue {
  names: RegExp;
  valueOf(name: string, escape?: string): RegExp;
  /** The (sticky) pattern of what may stand before the value and stays readable. */
  prefixOf?(name: string): RegExp | null;
  /** By the name and the value's first few characters: reading every value whole is quadratic. */
  isSecret(name: string, valueStart: string): boolean;
}

/** `text` with the value of every name that is a secret's masked. The value of any other name is
 *  searched too: a script given to a flag holds flags of its own. */
function maskNamedValues(text: string, { names, valueOf, prefixOf, isSecret }: NamedValue): string {
  let out = '';
  let copied = 0;
  names.lastIndex = 0;
  for (let found = names.exec(text); found; found = names.exec(text)) {
    if (!isSecret(found[1]!, text.slice(names.lastIndex, names.lastIndex + 4))) continue;
    let start = names.lastIndex;
    const prefix = prefixOf?.(found[1]!);
    if (prefix) {
      prefix.lastIndex = start;
      if (prefix.test(text)) start = prefix.lastIndex;
    }
    const value = valueOf(found[1]!, found[2]);
    value.lastIndex = start;
    if (!value.test(text)) continue;
    out += `${text.slice(copied, start)}***`;
    copied = value.lastIndex;
    names.lastIndex = copied;
  }
  return out + text.slice(copied);
}

const PARAM_VALUE = /[^&\s'"#]*/y;

/** A query parameter: a token, a signature, a key. */
const URL_PARAM: NamedValue = {
  names: /[?&]([\w.-]+)=/g,
  valueOf: () => PARAM_VALUE,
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

/** The credential ends before an escaped quote, which JSON inside a script's own quotes has. */
const HTTP_CREDENTIAL = /\b([Bb]earer|Basic)\s+(?:[^\s'"\\]|\\(?!["']))+/g;

/** A PEM block, or what is left of one that was cut. */
const PEM_BLOCK = /-----BEGIN [^-]+-----[\s\S]*?(?:-----END [^-]+-----|$)/g;

/** A quoted value, or a word after an HTTP scheme or alone. It goes on over a line break, but for
 *  one before a flag or an assignment. */
const WORD =
  /"[^"]*"|'[^']*'|(?:(?:bearer|basic)\s+)?\S+(?:[\t\n\r]+(?!--?[a-z]|[\w.-]+=[^\s=])\S+)*/iy;

/** A passphrase: `ps` drops the quotes round an argument, so all words up to a flag or an
 *  assignment can be its own. */
const PHRASE = /"[^"]*"|'[^']*'|\S+(?:\s+(?!--?[a-z]|[\w.-]+=)\S+)*/iy;

const commandValue = (name: string) => (/passphrase/i.test(name) ? PHRASE : WORD);

/** A header's value goes on after a `;` or a `,`: a cookie's pairs, a scheme's parameters, whose
 *  quoted values can hold a space. */
const HEADER_VALUE =
  /(?:(?<=\w=)"[^"]*"|"[^"\s]*"|[^\s'"])+(?:(?<=[;,])\s+(?:(?<=\w=)"[^"]*"|"[^"\s]*"|[^\s'"])+)*/y;

/** An `Authorization` value of two words, none yet read as its scheme: the first is one, or the
 *  secret with something that isn't a flag or a URL after it. */
const TWO_WORDS = String.raw`(?<=:\s*)[^\s'"]+\s+(?!--?[A-Za-z]|\w+:\/\/)`;
const AUTHORIZATION_VALUE = new RegExp(`(?:${TWO_WORDS})?${HEADER_VALUE.source}`, 'y');

/** The schemes that stay readable before a secret. Any other word there can be the secret itself. */
const AUTHORIZATION_SCHEME =
  /(?:Bearer|Basic|Digest|Token|Key|ApiKey|Bot|SSWS|GenieKey|Negotiate|NTLM|OAuth|Splunk|AWS4-HMAC-SHA256)\s+(?![\s'"]|--?[A-Z]|\w+:\/\/)/iy;

const isAuthorization = (name: string) => /^(?:proxy-)?authorization$/i.test(name);

const HEADER_PARTS: Omit<NamedValue, 'names'> = {
  valueOf: (name) => (isAuthorization(name) ? AUTHORIZATION_VALUE : HEADER_VALUE),
  prefixOf: (name) => (isAuthorization(name) ? AUTHORIZATION_SCHEME : null),
  isSecret: isSecretFlag,
};

/** A header (`X-Api-Key: x`). With no space after the colon only what `-H` (last in a cluster too:
 *  `-sH`) or `--header` is given is one: `auth:login` is a script's name, `my-auth:latest` an
 *  image's. */
const HEADER: NamedValue = {
  names:
    /(?:(?<![\w.-])(?:-[A-Za-z\d]{0,8}?H|--header)[=\s]*["']?|(?<![\w./-])(?=\w[\w-]*:\s))(\w[\w-]*):\s*/g,
  ...HEADER_PARTS,
};

/** A header given as a bare argument with no space after the colon, as HTTPie takes one: only a name
 *  no script or image has, whichever program is run. */
const BARE_HEADER: NamedValue = {
  names: /(?<![^\s'"])((?:proxy-)?authorization|(?:set-)?cookie|private-token|x-[\w-]+):(?=\S)/gi,
  ...HEADER_PARTS,
};

/** The rest of a JSON string whose quotes are escaped by `depth` backslashes: none, one in a script's
 *  double quotes, three in a string of that. A quote with more before it is the string's own. */
const jsonString = (depth: number) =>
  new RegExp(
    String.raw`(?:\\{${2 * depth + 2}}|\\{${2 * depth + 1}}"|(?!\\{${depth}}")[\s\S])+`,
    'y',
  );

/** A JSON argument's key and its string (`{"API_KEY":"x"}`), or a flag and the string after it in a
 *  list (`["--api-key","x"]`). A key in capitals is a variable's name; any other, a header's or a
 *  setting's, says so in its last word as a flag does (`"key-spacing":"error"` is no key). */
const JSON_STRING: NamedValue = {
  names: /"((?!--?no-)-[^"\\]+(?=\\{0,7}"\s*,)|[^"\\]+(?=\\{0,7}"\s*:))(\\{0,7})"\s*[:,]\s*\2"/g,
  valueOf: (_, escape = '') => jsonString(escape.length),
  prefixOf: (name) => (isAuthorization(name) ? AUTHORIZATION_SCHEME : null),
  isSecret: (name, valueStart) =>
    name.startsWith('-')
      ? !valueStart.startsWith('--') && isSecretFlag(name, valueStart)
      : (name === name.toUpperCase() ? isSecretVariable : isSecretFlag)(name, valueStart),
};

const JSON_NUMBER_VALUE = /[\d.eE+-]+/y;

/** A JSON key and its number, which is a secret less often: `{"maxTokens":4096}`. */
const JSON_NUMBER: NamedValue = {
  names: /"([^"\\]+)\\{0,7}"\s*:\s*(?=-?\d)/g,
  valueOf: () => JSON_NUMBER_VALUE,
  isSecret: isSecretFlag,
};

/** What is left of an argument: up to its closing quote where it has one, else a quoted value or the
 *  rest of its word. */
const PASS_VALUE =
  /(?<="pass:)[^"]+|(?<='pass:)[^']+|(?<!["']pass:)(?:"[^"]*"|'[^']*')|[^\s'"]\S*/y;

/** openssl's `pass:secret`, whichever flag takes it (`-passin`, `-passout`). */
const PASS_SOURCE: NamedValue = {
  names: /(?<![^\s'"])--?[\w.-]+(?:=|\s+|\\{0,7}"\s*,\s*\\{0,7})["']?(pass):/g,
  valueOf: () => PASS_VALUE,
  isSecret: () => true,
};

/** Between a flag and its argument: a space, or what parts the strings of a JSON list. */
const NEXT_ARGUMENT = String.raw`(?:\s+|\\{0,7}"\s*,\s*\\{0,7}")`;

/** Programs with a flag whose whole argument is a secret, though the flag means something else to
 *  others: `-u` is a user to `docker`, `-p` a port to `ssh`. */
const PROGRAM_SECRETS = [
  // All of `user:secret`: a token is often the user, or stands with no colon. `-u` can end a cluster;
  // with no space after it, only a colon tells one from `-XPUT`, and `-H` takes a header.
  {
    program: 'curl',
    folder: '',
    flag: `-[A-Za-z\\d#]*[uU]${NEXT_ARGUMENT}|-[uU](?=\\S)|-(?=[^\\s:'"]*:)[A-GI-Za-z\\d#]*?[uU](?=\\S)|--(?:proxy-)?user(?:=|${NEXT_ARGUMENT})`,
  },
  // With a space after it, `-p` asks for the password. A port mapping is a container's. Only from a
  // `bin`: `/var/lib/mysql` is its data.
  {
    program: '(?:mysql|mariadb)(?:-?(?:dump|admin|import|check|show|slap|pump|binlog|sh))?',
    folder: 'bin',
    flag: String.raw`-p(?=\S)(?!["']?(?:\s|$)|[\d.:]*\d:\d)`,
  },
].map(({ program, folder, flag }) => {
  // By name, in a `$(…)` too, or by path, but for what a flag names (`--name mysql`, `go test -run mysql`).
  const start = String.raw`(?:(?<![^\s'"(\x60]|\s(?:--?name|-run)\s)|(?<=${folder}[/\\]))${program}(?:\.exe)?(?=\\{0,7}["']|\s|$)`;
  // No `;` or newline, which can be in an argument whose quotes `ps` dropped: SQL, a JSON body.
  const end = String.raw`(?<!\S)(?:&&|\|\|?)(?!\S)`;
  const jsonValue = String.raw`(?<=,\s*")(?:[^"\\]|\\.)+|(?<=,\s*\\+")(?:[^"\\]|\\(?!"))+`;
  const value = String.raw`(?:${jsonValue}|(?<="-\w+)[^"]+|(?<='-\w+)[^']+|(?:[^\s'"]+:)?(?:"[^"]*"|'[^']*')|\S+)`;
  return new RegExp(`(${start})|${end}|(?<![^\\s'"])(${flag})${value}`, 'g');
});

/** `text` with the secret argument of a program's flag masked, from the program's name to where its
 *  command ends. */
function maskProgramSecrets(text: string, pattern: RegExp): string {
  let isRunning = false;
  return text.replace(pattern, (found, program?: string, flag?: string) => {
    if (flag !== undefined) return isRunning ? `${flag}***` : found;
    isRunning = program !== undefined;
    return found;
  });
}

/** A flag (`--api-key x`, `--githubToken=x`, `-token x`), but for `--no-…`. Another flag is no
 *  value: after one dash, only if it takes a secret itself, as a secret can start with a dash. */
const FLAG: NamedValue = {
  names:
    /(?<![\w.-])--?(?!-|no-)([\w.-]+)(?:=|\s+(?!--|-[\w.-]*(?:token|secret|password|pass|pwd|key|auth)(?:=|\s+[^\s-])))/gi,
  valueOf: commandValue,
  isSecret: isSecretFlag,
};

/** An assignment: a variable of a shell's script (`TOKEN=x run`), one of the environment, or
 *  `-Dapi.token=x`. A `--flag=` and a URL's parameter have their own rules. */
const ASSIGNMENT: NamedValue = {
  names: /(?<![\w.?&-])-?(?!-)([\w.-]+)=/g,
  valueOf: commandValue,
  isSecret: isSecretVariable,
};

/** `mask` run on a command line with the control characters macOS's `ps` prints as `\012` read as
 *  themselves, so a newline is no part of the name after it. A line that holds a real one is not
 *  that `ps`'s, and is left as it is. */
function withControlCharacters(command: string, mask: (command: string) => string): string {
  if (/\p{Cc}/u.test(command)) return mask(command);
  const read = command.replace(/\\(0[0-3][0-7])/g, (_, code: string) =>
    String.fromCharCode(parseInt(code, 8)),
  );
  return mask(read).replace(
    /\p{Cc}/gu,
    (char) => `\\${char.charCodeAt(0).toString(8).padStart(3, '0')}`,
  );
}

/**
 * A command line, as `ps` prints it, with the secrets it is known to carry
 * masked: PEM blocks, the value of a header, a flag, an assignment or a JSON key named
 * for a secret, openssl's `pass:`, curl's `-u`, a MySQL client's `-p`, a Bearer or Basic
 * credential, and its URLs' credentials. macOS's `ps` prints the
 * environment after the command of a process that rewrote its title, so a line can
 * hold every variable it was started with. `ps` drops the quotes round an argument,
 * so a value of several words is masked only to its first, but for a passphrase.
 */
export function maskCommandSecrets(command: string): string {
  return withControlCharacters(command, (line) => {
    const blocks = line.replace(PEM_BLOCK, '***').replace(HTTP_CREDENTIAL, '$1 ***');
    const structured = [JSON_STRING, JSON_NUMBER, PASS_SOURCE].reduce(maskNamedValues, blocks);
    return maskUrlCredentials(
      [HEADER, BARE_HEADER, FLAG, ASSIGNMENT].reduce(
        maskNamedValues,
        PROGRAM_SECRETS.reduce(maskProgramSecrets, structured),
      ),
    );
  });
}
