/** Takes secrets out of text Dash shows or hands on. */

/** What a flag or query parameter that carries a secret is named for. `pat` only
 *  as a word of its own: it is inside `path` and `compat`. */
const SECRET_NAME =
  '(?:token|signature|sig|secret|password|passwd|key|auth|credentials?|(?<![a-z])pat(?![a-z]))';

/** A query parameter that may carry a secret: a token, a signature, a key. */
const SECRET_PARAM = new RegExp(`([?&][\\w.-]*${SECRET_NAME}[\\w.-]*=)[^&\\s'"#]*`, 'gi');

/** `text` with its URLs' credentials masked: the user info up to the last `@`
 *  before the host (an unencoded `@` in a password included), and a token-like
 *  query parameter's value. */
function maskUrlCredentials(text: string): string {
  return text.replace(/(?<!\w)(\w+:\/\/)[^\s/]*@/g, '$1***@').replace(SECRET_PARAM, '$1***');
}

/** Git's output with the credentials of every remote in it masked: its URLs', and
 *  an scp-style `user@host:`'s user. */
export function maskCredentials(text: string): string {
  return maskUrlCredentials(text).replace(/(^|[\s'"(])[^\s@'"(/]+@([\w.-]+):/g, '$1***@$2:');
}

const HTTP_CREDENTIAL = /\b([Bb]earer|Basic)\s+[^\s'"]+/g;

/** A flag whose name ends in a secret's (`--api-key`, `--githubToken`), but for
 *  `--no-…`, and its value: a quoted one, or a word after an HTTP scheme or alone. */
const SECRET_FLAG = new RegExp(
  `((?<![\\w.-])--(?!no-)[\\w.-]*${SECRET_NAME}(?:=|\\s+(?!--)))` +
    `(?:"[^"]*"|'[^']*'|(?:(?:bearer|basic)\\s+)?\\S+)`,
  'gi',
);

/**
 * A command line, as `ps` prints it, with the secrets it is known to carry
 * masked: the value of a flag named for one, a Bearer or Basic credential, and
 * its URLs' credentials. `ps` drops the quotes round an argument, so a value of
 * several words is masked only to its first.
 */
export function maskCommandSecrets(command: string): string {
  return maskUrlCredentials(
    command.replace(HTTP_CREDENTIAL, '$1 ***').replace(SECRET_FLAG, '$1***'),
  );
}
