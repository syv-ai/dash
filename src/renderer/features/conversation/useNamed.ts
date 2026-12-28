import { useMemo } from 'react';
import { caughtAs } from '@shared/caught';
import type { LocatedFile } from '@shared/editor';
import { createResource, useResource } from '@renderer/platform';
import { locatedFiles } from './filePlaces';
import { namesIn, type Named } from './namesIn';
import { sessionNames } from './sessionNames';

/** What is at each of the paths a message names. */
const locatedPaths = createResource<{ cwd: string; paths: string[] }, Record<string, string>>({
  name: 'conversation.locatedPaths',
  key: ({ cwd, paths }) => JSON.stringify([cwd, paths]),
  staleMs: 60_000,
  fetch: async ({ cwd, paths }) => {
    const nowhere = caughtAs('conversation.locatePath', { found: 'nothing' } as LocatedFile);
    const at = await Promise.all(
      paths.map((filePath) => locatedFiles.ensure({ cwd, filePath }).catch(nowhere)),
    );
    return Object.fromEntries(paths.map((path, i) => [path, at[i]!.found]));
  },
});

const NONE: Named[] = [];

/**
 * The names in a message that are something: commands and agents its session
 * has, files and folders that exist. None before that is known, so no name takes
 * its ink and loses it again; where the session can't say, its commands and
 * agents count as they are written.
 */
export function useNamed(taskId: string, cwd: string, text: string): Named[] {
  const names = useMemo(() => (/[/@]/.test(text) ? namesIn(text) : NONE), [text]);
  const paths = names.flatMap((name) => (name.kind === 'path' ? [name.path] : []));
  const session = useResource(sessionNames, names.length > paths.length ? taskId : null);
  // The last ones stand while a name is typed on: the others in the message are still known.
  const places = useResource(locatedPaths, paths.length ? { cwd, paths } : null, {
    keepPrevious: true,
  }).data;
  const { data, status } = session;
  return useMemo(
    () =>
      names.filter((name) => {
        if (name.kind === 'path') return (places?.[name.path] ?? 'nothing') !== 'nothing';
        if (!data) return status === 'error';
        if (name.kind === 'agent') return data.agents.some((agent) => agent.name === name.name);
        return data.commands.some((command) =>
          [command.name, ...(command.aliases ?? [])].includes(name.name),
        );
      }),
    [names, places, data, status],
  );
}
