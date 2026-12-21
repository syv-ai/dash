import { useCallback, useDeferredValue, useMemo, type ReactNode, type RefObject } from 'react';
import { AtSign, Brain, FileText, FolderOpen, Link2, List, Trash2 } from 'lucide-react';
import { MEMORY_INDEX_FILE } from '@shared/memory';
import type { MemoryEntry, ProjectMemory } from '@shared/memory';
import type { FileContentSearch } from '@shared/search';
import { age } from '@shared/time';
import { copyText, confirm, revealInFolder, revealLabel, useMinuteClock } from '@renderer/platform';
import { useSectionOpen, useUi } from '@renderer/state/ui';
import { useRovingList } from '@renderer/ui/hooks';
import type { ListSearchField } from '@renderer/state/keyboard';
import { matchRange, matchRanges, plural, type TextRange } from '@renderer/lib';
import {
  Badge,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItems,
  ContextMenuTrigger,
  EmptyState,
  Notice,
  Tooltip,
} from '@renderer/ui/primitives';
import { DetailSection, SearchField, SearchNote, type SearchFailure } from '@renderer/ui/blocks';
import { Highlight, ListRow } from '@renderer/ui/components';
import { deleteMemory } from './actions';
import {
  MEMORY_ISSUE_LABELS,
  MEMORY_TYPE_LABELS,
  listMemories,
  memoryGroups,
  memoryIssueTexts,
  memoryMatches,
  memoryMention,
  memoryNotices,
  memorySearchRow,
  memorySearchable,
} from './memoryView';
import { useMemoryShown } from './store';

/**
 * A project's memories by type, with MEMORY.md and the instruction files
 * Claude Code loads beside them; search, and a menu per memory. Shown, the
 * memories count as seen.
 */
export function MemoryPane({
  projectId,
  projectPath,
  memory,
  emptyHint,
  instructions,
  activePath,
  onOpenFile,
  onOpenFileAt,
  onMention,
  query,
  onQuery,
  search,
  instructionHits,
  searchingInstructions,
  instructionsFailed,
}: {
  projectId: string;
  projectPath: string;
  memory: ProjectMemory;
  /** What the pane says when the folder holds no memory yet (`memoryScope`). */
  emptyHint: string;
  /** The repo's CLAUDE.md files, as the editor opens them. */
  instructions: readonly string[];
  /** The file the editor shows, to mark its row. */
  activePath: string | null;
  /** Open a memory (absolute) or an instruction file in the editor. */
  onOpenFile: (path: string) => void;
  /** Open an instruction file at a line a search matched. */
  onOpenFileAt: (path: string, range: TextRange) => void;
  /** Type a memory's mention into the task's prompt. */
  onMention: (mention: string) => void;
  /** What the search box holds: while it holds text, the rows that match. */
  query: string;
  onQuery: (text: string) => void;
  /** The search box's fold and keys, the host's: its toggle is in the host's top row. */
  search: { field: ListSearchField; listRef: RefObject<HTMLDivElement | null> };
  /** The instruction files' lines holding the query, once main has answered. */
  instructionHits?: FileContentSearch;
  /** Main is searching the instruction files. */
  searchingInstructions: boolean;
  /** Main's search of the instruction files failed. */
  instructionsFailed: SearchFailure | null;
}) {
  const { dir, hasIndex, entries } = memory;
  const notices = useMemo(() => memoryNotices(memory), [memory]);
  const { listRef } = search;
  const typed = useDeferredValue(query);
  const searching = typed.trim() !== '';
  const issues = useMemo(
    () => new Map(listMemories(entries).map((m) => [m.entry.file, m])),
    [entries],
  );
  const groups = useMemo(
    () => memoryGroups(entries.filter((e) => memoryMatches(e, typed))),
    [entries, typed],
  );
  // Searching, an instruction file shows when its path or its text matches,
  // its matching lines under it.
  const linesOf = useMemo(
    () => new Map(instructionHits?.files.map((f) => [f.path, f.matches]) ?? []),
    [instructionHits],
  );
  const shownInstructions = searching
    ? instructions.filter((path) => matchRanges(path, typed).length > 0 || linesOf.has(path))
    : instructions;
  const indexShown = hasIndex && (!searching || matchRanges(MEMORY_INDEX_FILE, typed).length > 0);
  const memoryCount = groups.reduce((n, g) => n + g.entries.length, 0);

  // One list for the keys, in the order the rows show: the index, each open
  // group's memories, then the instruction files and their matching lines.
  const sectionsOpen = useUi((s) => s.sectionsOpen);
  const opened = (id: string) => sectionsOpen[id] ?? true;
  const noMemory = entries.length === 0 && !hasIndex;
  const pathOf = (file: string) => `${dir}/${file}`;
  const rowsInOrder: { key: string; label: string; open: () => void; current: boolean }[] = [
    ...(!noMemory && indexShown
      ? [
          {
            key: 'index',
            label: MEMORY_INDEX_FILE,
            open: () => onOpenFile(pathOf(MEMORY_INDEX_FILE)),
            current: activePath === pathOf(MEMORY_INDEX_FILE),
          },
        ]
      : []),
    ...(noMemory ? [] : groups)
      .filter((g) => opened(`memory.${g.type}`))
      .flatMap((g) =>
        g.entries.map((entry) => ({
          key: `m:${entry.file}`,
          label: entry.name,
          open: () => onOpenFile(pathOf(entry.file)),
          current: activePath === pathOf(entry.file),
        })),
      ),
    ...(opened('memory.instructions') ? shownInstructions : []).flatMap((path) => [
      { key: `i:${path}`, label: path, open: () => onOpenFile(path), current: activePath === path },
      ...(searching ? (linesOf.get(path) ?? []) : []).map((match) => ({
        key: `l:${path}:${match.line}`,
        label: '',
        open: () => onOpenFileAt(path, matchRange(match)),
        current: false,
      })),
    ]),
  ];
  const nodes = rowsInOrder.map(({ key, label }) => ({
    key,
    depth: 0,
    focusable: true,
    ...(label ? { label } : {}),
  }));
  const roving = useRovingList({
    nodes,
    selectedIndex: rowsInOrder.findIndex((r) => r.current),
    onShow: (i) => rowsInOrder[i]?.open(),
    onOpen: (i) => rowsInOrder[i]?.open(),
  });
  const { listRef: rovingRef } = roving;
  const listRefs = useCallback(
    (el: HTMLDivElement | null) => {
      listRef.current = el;
      rovingRef(el);
    },
    [listRef, rovingRef],
  );
  // Shown, the memories are seen: the project row's "new" badge clears, and
  // stays clear while the pane follows the folder.
  useMemoryShown(projectId, projectPath);
  const now = useMinuteClock();

  const remove = async (entry: MemoryEntry) => {
    const ok = await confirm({
      message: hasIndex
        ? `Move "${entry.name}" to the Trash and drop its line from ${MEMORY_INDEX_FILE}?`
        : `Move "${entry.name}" to the Trash?`,
      confirmLabel: 'Move to Trash',
      destructive: true,
    });
    if (!ok) return;
    await deleteMemory(projectPath, entry.file);
  };

  const searchShown = memorySearchable(memory, instructions);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {searchShown && (
        <SearchField
          {...search.field}
          value={query}
          onChange={onQuery}
          placeholder="Search memories"
          count={
            searching
              ? [
                  plural(memoryCount, 'memory', 'memories'),
                  shownInstructions.length > 0 && plural(shownInstructions.length, 'file'),
                ]
                  .filter(Boolean)
                  .join(' · ')
              : undefined
          }
          busy={searchingInstructions}
        />
      )}
      <div
        ref={listRefs}
        onKeyDown={roving.onKeyDown}
        className="scrollbar-thin-hover min-h-0 flex-1 overflow-y-auto pt-2 pb-2"
      >
        <div className="px-1.5">
          {notices.map((notice) => (
            <Notice key={notice} className="mx-1 mb-2">
              {notice}
            </Notice>
          ))}

          {noMemory ? (
            <EmptyState
              illustration={Brain}
              title="No memories yet"
              description={emptyHint}
              className="flex-none"
            />
          ) : (
            indexShown && (
              <ListRow
                {...roving.rowProps('index')}
                size="sm"
                selected={activePath === pathOf(MEMORY_INDEX_FILE)}
                leading={<List size={14} strokeWidth={1.8} />}
                description="Index, loaded at session start"
                onClick={() => onOpenFile(pathOf(MEMORY_INDEX_FILE))}
              >
                <Highlight
                  text={MEMORY_INDEX_FILE}
                  ranges={matchRanges(MEMORY_INDEX_FILE, typed)}
                />
              </ListRow>
            )
          )}
        </div>
        {!noMemory && (
          <>
            {groups.map((group) => (
              <GroupSection
                key={group.type}
                id={`memory.${group.type}`}
                label={MEMORY_TYPE_LABELS[group.type]}
                count={group.entries.length}
              >
                {group.entries.map((entry) => {
                  const listed = issues.get(entry.file);
                  const row = memorySearchRow(entry, typed);
                  const flags = (listed?.issues ?? []).filter((i) => i !== 'untyped');
                  return (
                    <ContextMenu key={entry.file}>
                      <Tooltip
                        content={{
                          title: entry.file,
                          body: [
                            `Edited ${age(entry.mtimeMs, now)}`,
                            ...(listed ? memoryIssueTexts(listed) : []),
                          ].join('\n'),
                        }}
                      >
                        <ContextMenuTrigger asChild>
                          <ListRow
                            {...roving.rowProps(`m:${entry.file}`)}
                            size="sm"
                            selected={activePath === pathOf(entry.file)}
                            description={
                              row.description ? (
                                <Highlight
                                  text={row.description.text}
                                  ranges={row.description.ranges}
                                />
                              ) : undefined
                            }
                            // Each flag a caution badge, as the task header's
                            // labels are drawn (`md`, `normal`), in the warn role.
                            trailing={
                              flags.length > 0
                                ? flags.map((i) => (
                                    <Badge key={i} tone="warn" size="md" weight="normal">
                                      {MEMORY_ISSUE_LABELS[i]}
                                    </Badge>
                                  ))
                                : undefined
                            }
                            onClick={() => onOpenFile(pathOf(entry.file))}
                          >
                            <Highlight text={row.name.text} ranges={row.name.ranges} />
                          </ListRow>
                        </ContextMenuTrigger>
                      </Tooltip>
                      <ContextMenuContent>
                        <ContextMenuItems
                          items={[
                            {
                              label: 'Open',
                              icon: FileText,
                              onSelect: () => onOpenFile(pathOf(entry.file)),
                            },
                            {
                              label: 'Mention in prompt',
                              icon: AtSign,
                              onSelect: () => onMention(memoryMention(pathOf(entry.file))),
                            },
                            'separator',
                            {
                              label: 'Copy path',
                              icon: Link2,
                              onSelect: () => copyText(pathOf(entry.file), 'path'),
                            },
                            {
                              label: revealLabel(),
                              icon: FolderOpen,
                              onSelect: () => revealInFolder(pathOf(entry.file)),
                            },
                            'separator',
                            {
                              label: 'Delete',
                              icon: Trash2,
                              destructive: true,
                              onSelect: () => void remove(entry),
                            },
                          ]}
                        />
                      </ContextMenuContent>
                    </ContextMenu>
                  );
                })}
              </GroupSection>
            ))}
          </>
        )}
        {shownInstructions.length > 0 && (
          <GroupSection
            id="memory.instructions"
            label="Instructions"
            count={shownInstructions.length}
          >
            {shownInstructions.map((path) => (
              <div key={path}>
                <ListRow
                  {...roving.rowProps(`i:${path}`)}
                  size="sm"
                  selected={activePath === path}
                  leading={<FileText size={14} strokeWidth={1.8} />}
                  onClick={() => onOpenFile(path)}
                >
                  <Highlight text={path} ranges={searching ? matchRanges(path, typed) : []} />
                </ListRow>
                {searching &&
                  linesOf.get(path)?.map((match) => (
                    <ListRow
                      key={match.line}
                      {...roving.rowProps(`l:${path}:${match.line}`)}
                      size="sm"
                      indent={1}
                      leading={<span className="type-caption tabular-nums">{match.line}</span>}
                      onClick={() => onOpenFileAt(path, matchRange(match))}
                    >
                      <span className="font-mono">
                        <Highlight
                          text={match.preview}
                          ranges={[{ start: match.start, end: match.end }]}
                        />
                      </span>
                    </ListRow>
                  ))}
              </div>
            ))}
          </GroupSection>
        )}
        {searching && (
          <SearchNote
            className="m-1"
            failed={instructionsFailed}
            empty={
              !noMemory &&
              groups.length === 0 &&
              shownInstructions.length === 0 &&
              !indexShown &&
              'No matches'
            }
          />
        )}
      </div>
    </div>
  );
}

/** A group ("Feedback · 4") that folds away, as the PR overview's sections
 *  do; open until folded, and kept for the session under `id`. */
function GroupSection({
  id,
  label,
  count,
  children,
}: {
  id: string;
  label: string;
  count: number;
  children: ReactNode;
}) {
  const section = useSectionOpen(id, true);
  return (
    <DetailSection title={label} summary={String(count)} collapsible {...section}>
      {children}
    </DetailSection>
  );
}
