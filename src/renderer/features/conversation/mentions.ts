import type { AgentDefinition } from '@shared/slashCommands';
import type { RepoListing } from '@shared/editor';
import { replaceToken, searchFiles } from '@renderer/lib';
import type { SuggestionQuery, SuggestionTrigger } from '@renderer/ui/hooks';

/*
 * The message box's `@` menu, as data: the files and folders under the task's
 * folder and the agents, written as Claude Code reads them. It takes a path up
 * to the next space, so one with a space goes in quotes: `@"my notes.md"`. An
 * agent is `@"Explore (agent)"`.
 */

export type Mention =
  | {
      kind: 'file' | 'folder';
      path: string;
      /** What the search matched in `path`. */ indices: number[];
    }
  | { kind: 'agent'; agent: AgentDefinition };

export interface Mentionable {
  /** Folders among them. */
  paths: readonly string[];
  folders: ReadonlySet<string>;
  agents: readonly AgentDefinition[];
}

/** At most this many paths are listed, whatever the folder holds: typing stays quick. */
const PATHS = 50;

export function mentionable(
  { files, dirs }: RepoListing,
  agents: readonly AgentDefinition[],
): Mentionable {
  const folders = new Set(dirs);
  for (const file of files) {
    // The first folder up that is known has its own folders in already.
    for (let at = file.lastIndexOf('/'); at > 0; at = file.lastIndexOf('/', at - 1)) {
      const folder = file.slice(0, at);
      if (folders.has(folder)) break;
      folders.add(folder);
    }
  }
  return { paths: [...folders, ...files], folders, agents };
}

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

function matching({ paths, folders, agents }: Mentionable, typed: string): Mention[] {
  const query = typed.replace(/^"/, '');
  const mention = (path: string, indices: number[] = []): Mention => ({
    kind: folders.has(path) ? 'folder' : 'file',
    path,
    indices,
  });
  const named = agents
    .filter(({ name }) => name.toLowerCase().startsWith(query.toLowerCase()))
    .map((agent): Mention => ({ kind: 'agent', agent }));
  if (!query) {
    const top = paths.filter((path) => !path.includes('/')).sort();
    return [...top.slice(0, PATHS).map((path) => mention(path)), ...named];
  }
  const { hits } = searchFiles(paths, query, PATHS);
  const isNamed = ({ path }: { path: string }) =>
    nameOf(path).toLowerCase().startsWith(query.toLowerCase());
  const read = ({ path, indices }: { path: string; indices: number[] }) => mention(path, indices);
  // An agent so named comes before a file with the letters somewhere in its path.
  return [
    ...hits.filter(isNamed).map(read),
    ...named,
    ...hits.filter((hit) => !isNamed(hit)).map(read),
  ];
}

/** A path as it follows an `@`. */
export const mentionedPath = (path: string): string => (/\s/.test(path) ? `"${path}"` : path);

/** What follows the `@`. */
function written(mention: Mention): string {
  if (mention.kind === 'agent') return `"${mention.agent.name} (agent)"`;
  return mentionedPath(mention.kind === 'folder' ? `${mention.path}/` : mention.path);
}

/**
 * The mention the caret is in, or null: an `@` at the text's start or after a
 * space (so `a@b.c` isn't one), then a path up to the caret, which only an
 * opened quote lets have spaces.
 */
export function mentionAt(text: string, caret: number): SuggestionQuery | null {
  const query = /(?:^|\s)@("[^"\n]*|[^\s"@]*)$/.exec(text.slice(0, caret))?.[1];
  return query === undefined ? null : { start: caret - query.length - 1, query };
}

/** `@` completion over a folder's paths and a session's agents, for `useSuggestionField`. */
export const MENTION: SuggestionTrigger<Mention, Mentionable> = {
  at: mentionAt,
  filter: matching,
  // As in Claude Code: Enter sends what was typed, unless an arrow chose a row.
  leads: () => false,
  // In quotes the caret ends up past the closing one, where no path goes on.
  goesOn: (mention) => mention.kind === 'folder' && !written(mention).startsWith('"'),
  value: written,
  insert: (text, { start, query }, caret, name) =>
    replaceToken(
      text,
      { start, caret },
      { sigil: '@', name, rest: query.startsWith('"') ? /[^"\n]*"?/ : /[^\s"]*/ },
    ),
};
