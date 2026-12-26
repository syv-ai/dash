import { useMemo, type ChangeEvent, type KeyboardEvent, type RefObject } from 'react';
import { Bot, File, Folder } from 'lucide-react';
import type { SessionNames, SlashCommand } from '@shared/slashCommands';
import { createResource, request, track, useResource } from '@renderer/platform';
import type { Suggestion } from '@renderer/ui/primitives';
import { Highlight } from '@renderer/ui/components';
import { useSuggestionField } from '@renderer/ui/hooks';
import { repoListing } from '@renderer/features/files';
import { MENTION, mentionable, type Mention } from './mentions';
import { SLASH } from './slashCommands';

/** What `/` and `@` can name in a task's session, files aside. */
const sessionNames = createResource<string, SessionNames>({
  name: 'conversation.names',
  key: (taskId) => taskId,
  fetch: (taskId) => request('conversation:names', { taskId }),
  // Read again for each draft that names something: a skill may be new.
  staleMs: 0,
});

const pickedCommand = () => track('conversation_name_picked', { kind: 'command' });
const pickedMention = ({ kind }: Mention) =>
  track('conversation_name_picked', { kind: kind === 'agent' ? 'agent' : 'file' });

const commandRow = ({ name, argumentHint, description }: SlashCommand): Suggestion => ({
  value: name,
  label: (
    <>
      /{name}
      {argumentHint && <span className="text-ink-3"> {argumentHint}</span>}
      <span className="pl-2 type-caption">{description}</span>
    </>
  ),
});

function mentionRow(mention: Mention): Suggestion {
  const value = MENTION.value(mention);
  if (mention.kind === 'agent') {
    const { name, description } = mention.agent;
    return {
      value,
      leading: <Bot size={14} strokeWidth={1.8} />,
      label: (
        <>
          {name}
          <span className="pl-2 type-caption">{description}</span>
        </>
      ),
    };
  }
  const { path, indices, kind } = mention;
  const cut = path.lastIndexOf('/') + 1;
  const Icon = kind === 'folder' ? Folder : File;
  return {
    value,
    leading: <Icon size={14} strokeWidth={1.8} />,
    label: (
      <>
        <Highlight
          text={path.slice(cut)}
          indices={indices.filter((i) => i >= cut).map((i) => i - cut)}
        />
        {kind === 'folder' && '/'}
        <span className="pl-2 type-caption">
          <Highlight text={path.slice(0, cut)} indices={indices.filter((i) => i < cut)} />
        </span>
      </>
    ),
  };
}

/** The message box's `/` and `@` lists: at most one is open, as the caret is in one name. */
export function useCompletion({
  field,
  taskId,
  cwd,
  text,
  setText,
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  taskId: string;
  cwd: string;
  text: string;
  setText: (text: string, edit?: ChangeEvent<HTMLTextAreaElement>) => void;
}) {
  const mayMention = text.includes('@');
  const mayRun = text.trimStart().startsWith('/');
  const names = useResource(sessionNames, mayRun || mayMention ? taskId : null).data;
  const listing = useResource(repoListing, mayMention ? { cwd, hash: null } : null).data;
  const mentionables = useMemo(
    () => listing && mentionable(listing, names?.agents ?? []),
    [listing, names],
  );
  const slash = useSuggestionField({
    field,
    text,
    setText,
    trigger: SLASH,
    source: names?.commands,
    onPicked: pickedCommand,
  });
  const mention = useSuggestionField({
    field,
    text,
    setText,
    trigger: MENTION,
    source: mentionables,
    onPicked: pickedMention,
  });

  const open = slash.open ? slash : mention;
  return {
    menu: {
      open: open.open,
      label: slash.open ? 'Commands and skills' : 'Files and agents',
      items: slash.open ? slash.items.map(commandRow) : mention.items.map(mentionRow),
      active: open.active,
      onActiveChange: open.setActive,
      onClose: open.close,
      onPick: open.pick,
    },
    onChange: (e: ChangeEvent<HTMLTextAreaElement>) => {
      slash.onChange(e);
      mention.onSelect();
    },
    onSelect: () => {
      slash.onSelect();
      mention.onSelect();
    },
    /** Run first in the field's keydown; true when a list took the key. */
    onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => open.onKeyDown(e),
  };
}
