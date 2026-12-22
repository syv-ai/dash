/** Takes secrets out of text Dash shows or hands on. */

/** A query parameter that may carry a secret: a token, a signature, a key. */
const SECRET_PARAM =
  /([?&][\w.-]*(?:token|sig|signature|secret|password|passwd|key|auth|credential)[\w.-]*=)[^&\s'"#]*/gi;

/**
 * `text` with the credentials of every URL in it masked: a URL's user info up
 * to the last `@` before its host (an unencoded `@` in a password included),
 * an scp-style `user@host:` the same way, and a token-like query parameter's
 * value.
 */
export function maskCredentials(text: string): string {
  return text
    .replace(/(?<!\w)(\w+:\/\/)[^\s/]*@/g, '$1***@')
    .replace(/(^|[\s'"(])[^\s@'"(/]+@([\w.-]+):/g, '$1***@$2:')
    .replace(SECRET_PARAM, '$1***');
}

/** A flag named for a secret (`--api-key`, `--githubToken`) and its value, quoted or not. */
const SECRET_FLAG =
  /((?<![\w.-])--[\w.-]*(?:key|token|secret|password)(?:=|\s+(?!--)))(?:"[^"]*"|'[^']*'|\S+)/gi;

/** A command line with the value of every flag named for a secret masked, and
 *  the credentials of its URLs. */
export function maskCommandSecrets(command: string): string {
  return maskCredentials(command.replace(SECRET_FLAG, '$1***'));
}
