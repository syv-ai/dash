/** What Claude Code (2.1.358) finds in a command that keeps it from checking it. */
const UNCHECKED = [
  'A $ followed by non-ASCII text in this command',
  'A backslash before a space or line break in this command',
  'A bracket word or a ( ) list in this command',
  'A file named by a variable or nested command',
  'A group of commands in parentheses or braces',
  'A nested command in this command',
  'A quote after an opening brace in this command',
  'A shell keyword or opening brace in this command',
  'A variable in this command',
  'A variable or command inside double quotes in this command',
  'A variable or loop in this command',
  'A variable set in front of a declaration inside a branch or loop',
  'A variable set in this command',
  'Code in parentheses in this command',
  'Text after a # in a for or select list in this command',
  'Text after a # inside [ ] or [[ ]] in this command',
  'Text after a closing ] in this command',
  "Text after an = sign in this command's options",
  'Text in or next to a brace pattern in this command',
  'Text right after an = inside [[ ]] in this command',
  'The variables set in front of declarations in this command',
  'This command changes folder, so the files it uses',
  'This command changes folder, so what it may create, change or delete',
  'This command changes folder, so where it saves its output',
  'Words after a redirect in this command',
];

/**
 * What Claude Code says of a command under it, which nothing on screen sets
 * apart from the command itself. Only its sentences whole: one that merely
 * reads like them could be a command, and a new one shows as part of it.
 */
export const SAID_OF_COMMAND: ReadonlySet<string> = new Set([
  ...UNCHECKED.map((what) => `${what} can't be checked before it runs`),
  "Variables set in front of a declaration in this command can't all be checked before it runs",
  'This command requires approval',
]);
