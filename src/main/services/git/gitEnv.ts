/**
 * The environment Dash's own git runs in: `env` with git's messages in English,
 * the language every match on its output is written for. Only the messages:
 * `LC_ALL=C` would also make a non-ASCII character several of the C character
 * type's, so a content search would miss it and a hook could fail to read it.
 * `LC_ALL` outranks `LC_MESSAGES`, so its value moves to what else it set.
 * `LANGUAGE` goes too: git asks a server for its messages in that language.
 */
export function gitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const { LC_ALL, ...rest } = env;
  delete rest.LANGUAGE;
  if (LC_ALL) rest.LANG = rest.LC_CTYPE = LC_ALL;
  return { ...rest, LC_MESSAGES: 'C' };
}
