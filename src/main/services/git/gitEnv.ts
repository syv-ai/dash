/** Every locale category but the messages. */
const OTHER_CATEGORIES = [
  'LC_ADDRESS',
  'LC_COLLATE',
  'LC_CTYPE',
  'LC_IDENTIFICATION',
  'LC_MEASUREMENT',
  'LC_MONETARY',
  'LC_NAME',
  'LC_NUMERIC',
  'LC_PAPER',
  'LC_TELEPHONE',
  'LC_TIME',
];

/**
 * The environment Dash's own git runs in: `env` with git's messages in English,
 * the language every match on its output is written for. Only the messages:
 * `LC_ALL=C` would also make a non-ASCII character several of the C character
 * type's, so a content search would miss it and a hook could fail to read it.
 * `LC_ALL` outranks `LC_MESSAGES`, so it goes, its value set on every other
 * category: a hook sorts and reads as it does in the person's terminal.
 * `LANGUAGE` goes too: git asks a server for its messages in that language.
 */
export function gitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const { LC_ALL, ...rest } = env;
  delete rest.LANGUAGE;
  if (LC_ALL) for (const category of OTHER_CATEGORIES) rest[category] = LC_ALL;
  return { ...rest, LC_MESSAGES: 'C' };
}
