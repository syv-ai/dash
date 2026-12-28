import { common, createLowlight } from 'lowlight';

/** A stretch of code: plain, or drawn in the class of what it is. */
export type CodePart = string | { look: string | undefined; parts: CodePart[] };

/** Longer code shows plain: a grammar's time grows with it, and the window waits. */
const MAX_CHARS = 20_000;

const LOOKS: Record<string, string> = Object.fromEntries(
  Object.entries({
    'text-syntax-keyword': 'keyword doctag section selector-tag selector-pseudo template-tag meta',
    'text-syntax-string': 'string regexp char link quote',
    'text-syntax-literal': 'number literal symbol bullet variable template-variable',
    'text-syntax-name': 'title name selector-id selector-class',
    'text-syntax-type': 'type built_in attr attribute property selector-attr',
    'text-ink-3': 'comment',
    'text-loc-add': 'addition',
    'text-loc-del': 'deletion',
    'font-semibold': 'strong',
    italic: 'emphasis',
  }).flatMap(([look, scopes]) => scopes.split(' ').map((scope) => [`hljs-${scope}`, look])),
);

type Grammar = (typeof common)[string];

const SHELL_WORDS =
  'if|then|else|elif|fi|for|while|until|do|done|case|esac|in|select|function|time';
/**
 * Where a command may start: a line's start (not one carried on from the line
 * above), or after what joins two, and past the variables set for it. Counted,
 * not `*`: it is tried at every character, so a long run would take seconds.
 */
const COMMAND_START = String.raw`(?<=(?:(?<!\\\n[ \t]{0,20})^|&&|[|;(]|\b(?:do|then|else|sudo)[ \t])[ \t]{0,20}(?:\w{1,40}=\S{0,80}[ \t]{1,4}){0,4})`;

/**
 * highlight.js colours a builtin's name wherever it stands (the `test` of
 * `pnpm test`) and no other command. Here the word that is the command takes
 * the colour, and so do its flags.
 */
const shell: Grammar = (hljs) => {
  const bash = common.bash!(hljs);
  return {
    ...bash,
    keywords: { ...(bash.keywords as Record<string, string[]>), built_in: [] },
    contains: [
      ...bash.contains,
      {
        scope: 'title',
        begin: new RegExp(`${COMMAND_START}(?!(?:${SHELL_WORDS})\\b)[\\w./~-]+(?=[\\s;|&)]|$)`),
      },
      { scope: 'attr', begin: /(?<=\s)--?[A-Za-z][\w-]*/ },
    ],
  };
};

type Lowlight = ReturnType<typeof createLowlight>;
type TreeNode = ReturnType<Lowlight['highlight']>['children'][number];

let lowlight: Lowlight | null = null;

function partOf(node: TreeNode): CodePart {
  if (node.type === 'text') return node.value;
  if (node.type !== 'element') return '';
  const [scope] = Array.isArray(node.properties.className) ? node.properties.className : [];
  return { look: LOOKS[String(scope)], parts: node.children.map(partOf) };
}

/**
 * Code in `lang`'s colours, worked out at once, so code still being written
 * never shows plain first. A language not known, or none, comes back plain: a
 * guess would change its mind as the code grows.
 */
export function highlight(code: string, lang: string | undefined): CodePart[] {
  // The fence may say more than the language (```ts title="a.ts").
  const name = lang
    ?.trim()
    .split(/[\s,{:]/)[0]
    ?.toLowerCase();
  if (!name || code.length > MAX_CHARS) return [code];
  // Made on first use: a window that shows no code doesn't wait for its grammars.
  lowlight ??= createLowlight({ ...common, bash: shell });
  return lowlight.registered(name) ? lowlight.highlight(name, code).children.map(partOf) : [code];
}
