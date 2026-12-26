import { useMemo, useState } from 'react';
import { File } from 'lucide-react';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Keys,
  Modal,
  useModalClose,
  useModalLeave,
} from '@renderer/ui/primitives';
import { Highlight, StatusDot } from '@renderer/ui/components';
import { searchFiles, type FileHit } from '@renderer/lib';
import { useResource } from '@renderer/platform';
import { commands, focus } from '@renderer/state/keyboard';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import type { PaletteMode } from '@renderer/state/ui';
import { STATE_LABELS, STATE_ORDER } from '@renderer/features/tasks';
import { useTaskStateList } from '@renderer/features/sidebar';
import { openFileAt, repoListingKey, WORKING_VIEW } from '@renderer/features/editor';
import { repoListing } from '@renderer/features/files';
import {
  commandRows,
  type CommandRow,
  type Leave,
  matchKeywords,
  paletteMode,
  runChosen,
  searchOf,
} from './paletteRows';

/** At most this many files render, whatever the tree holds: typing stays quick. */
const FILE_ROWS = 50;

const PLACEHOLDER: Record<PaletteMode, string> = {
  tasks: 'Find a task, or > for commands…',
  commands: 'Run a command…',
  files: 'Open a file by name…',
};

/** ⌘K: one box that finds a task, runs a command after `>`, or (⌘P) opens a file. */
export function Palette({ mode, onClose }: { mode: PaletteMode; onClose: () => void }) {
  // Read while rendering, before the box takes focus: the pane a command acts
  // in, and what is active there (an `enabled` may read where focus is).
  const [origin] = useState((): Origin => {
    const from = focus.pane()?.id ?? null;
    return { from, rows: commandRows(commands.all(), from) };
  });
  return (
    <Modal onClose={onClose} size="w-120" aria-label="Command palette">
      {/* Keyed by mode: a chord that turns the box starts its line afresh. */}
      <PaletteBox key={mode} opened={mode} origin={origin} />
    </Modal>
  );
}

/** Where the box was opened from. */
interface Origin {
  from: string | null;
  rows: readonly CommandRow[];
}

function PaletteBox({ opened, origin }: { opened: PaletteMode; origin: Origin }) {
  const [text, setText] = useState(opened === 'commands' ? '>' : '');
  const mode = paletteMode(opened, text);
  const leave = useModalLeave();
  return (
    <Command loop filter={matchKeywords} shouldFilter={mode !== 'files'}>
      <CommandInput
        autoFocus
        value={text}
        onValueChange={setText}
        placeholder={PLACEHOLDER[mode]}
      />
      <CommandList palette>
        {mode === 'tasks' && <TaskRows />}
        {mode === 'commands' && <CommandRows from={origin.from} rows={origin.rows} leave={leave} />}
        {mode === 'files' && <FileRows search={searchOf(text)} leave={leave} />}
      </CommandList>
    </Command>
  );
}

function TaskRows() {
  const close = useModalClose();
  const rows = useTaskStateList();
  const selectTask = useProjects((s) => s.selectTask);
  return (
    <>
      <CommandEmpty>No matching task</CommandEmpty>
      {STATE_ORDER.map((state) => {
        const group = rows.filter((r) => r.state === state);
        if (group.length === 0) return null;
        return (
          <CommandGroup key={state} heading={STATE_LABELS[state]}>
            {group.map(({ task, projectName = '' }) => (
              <CommandItem
                key={task.id}
                value={task.id}
                keywords={[task.name, projectName]}
                onSelect={() => {
                  selectTask(task.projectId, task.id);
                  close();
                }}
              >
                <StatusDot state={state} />
                <span className="min-w-0 flex-1 truncate">{task.name}</span>
                <span className="type-caption shrink-0">{projectName}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        );
      })}
    </>
  );
}

function CommandRows({
  from,
  rows,
  leave,
}: {
  from: string | null;
  rows: readonly CommandRow[];
  leave: Leave;
}) {
  const categories = [...new Set(rows.map((r) => r.category))];
  return (
    <>
      <CommandEmpty>No matching command</CommandEmpty>
      {categories.map((category) => (
        <CommandGroup key={category} heading={category}>
          {rows
            .filter((r) => r.category === category)
            .map((row) => (
              <CommandItem
                key={row.id}
                value={row.id}
                keywords={[row.label, row.category]}
                onSelect={() => runChosen(row.id, from, leave)}
              >
                <span className="min-w-0 flex-1 truncate">{row.label}</span>
                {row.keys && <Keys keys={row.keys} />}
              </CommandItem>
            ))}
        </CommandGroup>
      ))}
    </>
  );
}

function FileRows({ search, leave }: { search: string; leave: Leave }) {
  const task = useProjects(selectActiveTask);
  const listing = useResource(repoListing, task ? repoListingKey(task.path, WORKING_VIEW) : null);
  const files = listing.data?.files;
  // An empty query lists the first files in the listing's order, unmarked.
  const hits = useMemo<FileHit[]>(() => {
    if (!files) return [];
    if (!search.trim())
      return files.slice(0, FILE_ROWS).map((path) => ({ path, indices: [], score: 0 }));
    return searchFiles(files, search, FILE_ROWS).hits;
  }, [files, search]);
  const empty = !task
    ? 'Open a task to find its files'
    : !files
      ? 'Reading the files…'
      : 'No matching file';
  return (
    <>
      <CommandEmpty>{empty}</CommandEmpty>
      {hits.map(({ path, indices }) => {
        const cut = path.lastIndexOf('/') + 1;
        return (
          <CommandItem
            key={path}
            value={path}
            onSelect={() => leave(() => openFileAt(path, undefined, { focus: true }))}
          >
            <File size={14} strokeWidth={1.8} className="text-icon" />
            <span className="shrink-0 truncate">
              <Highlight
                text={path.slice(cut)}
                indices={indices.filter((i) => i >= cut).map((i) => i - cut)}
              />
            </span>
            <span className="min-w-0 flex-1 truncate type-caption">
              <Highlight text={path.slice(0, cut)} indices={indices.filter((i) => i < cut)} />
            </span>
          </CommandItem>
        );
      })}
    </>
  );
}
