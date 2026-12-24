/** Takes secrets out of text Dash shows or hands on. */

/** What a URL parameter that carries a secret is named for, anywhere in its name. `pat`, `pass` and
 *  `pwd` only as words of their own: they are inside `path`, `bypass` and the like. */
const SECRET_IN_PARAM =
  /token|signature|sig|secret|password|passwd|passphrase|key|auth|credentials?|(?<![a-z])(?:pat|pass|pwd)(?![a-z])/i;

/** How a word of a secret's name ends, in a flag and in an assignment alike: `authtoken`, `key2`. */
const SECRET_WORD =
  /(?:token|secrets?|passwords?|passwd|passphrase|credentials?|cookies?|signature|sig|key|auth|authorization)\d*$/;
/** Words that name a secret in a flag or a header only by themselves: `pat` ends `compat`, `pass`
 *  ends `bypass`. */
const SECRET_FLAG_WORD = /^(?:pat|pass|pwd)\d*$/;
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

/** Whether `name` is the shell's working directory: `pwd` alone, unless its value starts as no path
 *  (`UID=sa;PWD=x`). */
function isWorkingDirectory(name: string, valueStart: string): boolean {
  return /^pwd$/i.test(name) && /^["']?(?:(?:~|\.\.?)?[\\/]|[a-z]:[\\/])/i.test(valueStart);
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
  if (/^pwd$/i.test(name)) return !isWorkingDirectory(name, valueStart);
  const { whole, humps } = wordsOf(name);
  return [...whole, ...humps].some(
    (word) => SECRET_WORD.test(word) || SECRET_VARIABLE_WORD.test(word),
  );
}

/** Where a value goes by a name: `names` (global) finds the name, its group 1, and what stands
 *  between the two; `valueOf` gives the (sticky) pattern that reads the value from there. */
interface NamedValue {
  names: RegExp;
  valueOf(name: string): RegExp;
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
    const value = valueOf(found[1]!);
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

const HTTP_CREDENTIAL = /\b([Bb]earer|Basic)\s+[^\s'"]+/g;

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

/** Where HTTPie (or its lookalike `xh`) is the program run, which takes a header as a bare argument:
 *  first in the line, a script or a shell's command, or by its path. Elsewhere `http` is a plain
 *  word (`ngrok http 80`). */
const HTTPIE = new RegExp(
  [
    String.raw`(?:^|[;|&(\n][ \t]*|\s-(?:\w*c|m)\s+["']?`,
    String.raw`|(?<!\S)(?:sudo|env|time|watch|xargs|\w+=\S*)[ \t]+|[\\/](?:bin|Scripts)[\\/])`,
    String.raw`(?:https?|httpie|xhs?)(?:\.exe)?(?=\s)`,
  ].join(''),
  'g',
);

/** What ends a command in a shell's script. */
const COMMAND_END = /\s(?:&&|\|\|?|;)\s|\n/g;

/** A header HTTPie is given with no space after the colon; with one, `HEADER` has it. */
const HTTPIE_HEADER: NamedValue = {
  names: /(?<![^\s'"])(\w[\w-]*):(?=\S)/g,
  ...HEADER_PARTS,
};

/** `text` with the headers of each HTTPie command in it masked. */
function maskHttpieHeaders(text: string): string {
  let out = '';
  let copied = 0;
  HTTPIE.lastIndex = 0;
  while (HTTPIE.test(text)) {
    const start = HTTPIE.lastIndex;
    COMMAND_END.lastIndex = start;
    const end = COMMAND_END.exec(text)?.index ?? text.length;
    out += text.slice(copied, start) + maskNamedValues(text.slice(start, end), HTTPIE_HEADER);
    copied = HTTPIE.lastIndex = end;
  }
  return out + text.slice(copied);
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
 * masked: PEM blocks, the value of a header, a flag or an assignment named for a secret, a
 * Bearer or Basic credential, and its URLs' credentials. macOS's `ps` prints the
 * environment after the command of a process that rewrote its title, so a line can
 * hold every variable it was started with. `ps` drops the quotes round an argument,
 * so a value of several words is masked only to its first, but for a passphrase.
 */
export function maskCommandSecrets(command: string): string {
  return withControlCharacters(command, (line) => {
    const blocks = line.replace(PEM_BLOCK, '***').replace(HTTP_CREDENTIAL, '$1 ***');
    const headers = maskHttpieHeaders(maskNamedValues(blocks, HEADER));
    return maskUrlCredentials([FLAG, ASSIGNMENT].reduce(maskNamedValues, headers));
  });
}
