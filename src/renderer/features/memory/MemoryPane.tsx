import { useCallback, useDeferredValue, useMemo, type ReactNode, type RefObject } from 'react';
import {
  AtSign,
  Brain,
  FileText,
  FolderOpen,
  Link2,
  List,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { isNewMemory, MEMORY_INDEX_FILE } from '@shared/memory';
import type { MemoryEntry, ProjectMemory } from '@shared/memory';
import type { FileContentSearch } from '@shared/search';
import { ago, fullDate } from '@shared/time';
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
import {
  DetailSection,
  SearchField,
  SearchNote,
  StackClear,
  StackList,
  type SearchFailure,
} from '@renderer/ui/blocks';
import { Highlight, ListRow } from '@renderer/ui/components';
import { deleteMemory } from './actions';
import {
  MEMORY_ISSUE_LABELS,
  MEMORY_TYPE_LABELS,
  listMemories,
  memoryDateTexts,
  memoryGroups,
  memoryIndexFill,
  memoryIssueTexts,
  memoryMatches,
  memoryMention,
  memoryNotices,
  memorySearchRow,
  memorySearchable,
} from './memoryView';
import { useMemoryShown, type MemoryShown } from './store';

/** The CLAUDE.md files of a worktree on show, and the search of their text. */
interface MemoryInstructions {
  /** As the editor opens them. */
  paths: readonly string[];
  /** Open one at a line a search matched. */
  onOpenAt: (path: string, range: TextRange) => void;
  /** Their lines holding the query, once main has answered. */
  hits?: FileContentSearch;
  /** Main is searching them. */
  searching: boolean;
  /** Main's search of them failed. */
  failed: SearchFailure | null;
}

const NO_PATHS: readonly string[] = [];

/** The badge on the index's row as it fills up; a caution, as Claude stops seeing what is past the limit. */
const INDEX_BADGE = { fits: null, near: 'nearly full', over: 'over the limit' } as const;

/**
 * A project's memories by type, with MEMORY.md and, where a worktree is on
 * show, the instruction files Claude Code loads beside them; search, and a
 * menu per memory. Shown, the memories count as seen; those new since the
 * look before stay marked until the pane goes.
 */
export function MemoryPane({
  surface,
  projectId,
  projectPath,
  memory,
  emptyHint,
  instructions,
  activePath,
  onOpenFile,
  openLabel = 'Open',
  onMention,
  query,
  onQuery,
  search,
}: {
  surface: MemoryShown['surface'];
  projectId: string;
  projectPath: string;
  memory: ProjectMemory;
  /** What the pane says when the folder holds no memory yet (`memoryScope`). */
  emptyHint: string;
  /** Absent with no worktree on show (a project's page). */
  instructions?: MemoryInstructions;
  /** The file the editor shows, to mark its row. */
  activePath: string | null;
  /** Open a memory (absolute) or an instruction file. */
  onOpenFile: (path: string) => void;
  /** What opening does, for a memory's menu. */
  openLabel?: string;
  /** Type a memory's mention into the task's prompt; absent with no task to type into. */
  onMention?: (mention: string) => void;
  /** What the search box holds: while it holds text, the rows that match. */
  query: string;
  onQuery: (text: string) => void;
  /** The search box's fold and keys, the host's: its toggle is in the host's top row. */
  search: { field: ListSearchField; listRef: RefObject<HTMLDivElement | null> };
}) {
  const { dir, index, entries } = memory;
  const hasIndex = index !== null;
  const fill = index && memoryIndexFill(index);
  const instructionPaths = instructions?.paths ?? NO_PATHS;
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
    () => new Map(instructions?.hits?.files.map((f) => [f.path, f.matches]) ?? []),
    [instructions?.hits],
  );
  const shownInstructions = searching
    ? instructionPaths.filter((path) => matchRanges(path, typed).length > 0 || linesOf.has(path))
    : instructionPaths;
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
        open: () => instructions?.onOpenAt(path, matchRange(match)),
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
  const seenBefore = useMemoryShown({ projectId, projectPath, surface });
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

  const searchShown = memorySearchable(memory, instructionPaths);
  // The sections' headings stack at the list's edges, in their order.
  const typeSections = noMemory ? [] : groups;
  const sectionCount = typeSections.length + (shownInstructions.length > 0 ? 1 : 0);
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
          busy={instructions?.searching ?? false}
        />
      )}
      <StackList ref={listRefs} onKeyDown={roving.onKeyDown} count={sectionCount}>
        <StackClear above={0}>
          <div className="px-1.5 pt-2">
            {notices.map(({ text, tone }) => (
              <Notice
                key={text}
                tone={tone}
                icon={tone && <TriangleAlert size={14} strokeWidth={1.8} />}
                className="mx-1 mb-2"
              >
                {text}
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
              fill &&
              indexShown && (
                <ListRow
                  {...roving.rowProps('index')}
                  size="sm"
                  selected={activePath === pathOf(MEMORY_INDEX_FILE)}
                  leading={<List size={14} strokeWidth={1.8} />}
                  description={`Index, loaded at session start · ${fill.text}`}
                  descriptionWraps
                  trailing={
                    INDEX_BADGE[fill.level] ? (
                      <Badge tone="warn" size="md" weight="normal">
                        {INDEX_BADGE[fill.level]}
                      </Badge>
                    ) : undefined
                  }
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
        </StackClear>
        {typeSections.map((group, at) => (
          <GroupSection
            key={group.type}
            stackIndex={at}
            id={`memory.${group.type}`}
            label={MEMORY_TYPE_LABELS[group.type]}
            count={group.entries.length}
          >
            {group.entries.map((entry) => {
              const listed = issues.get(entry.file);
              const row = memorySearchRow(entry, typed);
              const flags = (listed?.issues ?? []).filter((i) => i !== 'untyped');
              const isNew = isNewMemory(entry.mtimeMs, seenBefore);
              return (
                <ContextMenu key={entry.file}>
                  <Tooltip
                    content={{
                      title: entry.file,
                      body: [
                        ...memoryDateTexts(entry, fullDate),
                        ...(listed ? memoryIssueTexts(listed) : []),
                      ].join('\n'),
                    }}
                  >
                    <ContextMenuTrigger asChild>
                      <ListRow
                        {...roving.rowProps(`m:${entry.file}`)}
                        size="sm"
                        selected={activePath === pathOf(entry.file)}
                        tinted={isNew}
                        badges={isNew && <Badge size="sm">New</Badge>}
                        description={
                          <>
                            {row.description && (
                              <span className="block">
                                <Highlight
                                  text={row.description.text}
                                  ranges={row.description.ranges}
                                />
                              </span>
                            )}
                            <span className="block tabular-nums">
                              {memoryDateTexts(entry, (ms) => ago(ms, now)).join(' · ')}
                            </span>
                          </>
                        }
                        descriptionWraps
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
                          label: openLabel,
                          icon: FileText,
                          onSelect: () => onOpenFile(pathOf(entry.file)),
                        },
                        ...(onMention
                          ? [
                              {
                                label: 'Mention in prompt',
                                icon: AtSign,
                                onSelect: () => onMention(memoryMention(pathOf(entry.file))),
                              },
                            ]
                          : []),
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
        {shownInstructions.length > 0 && (
          <GroupSection
            id="memory.instructions"
            stackIndex={typeSections.length}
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
                      onClick={() => instructions?.onOpenAt(path, matchRange(match))}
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
            failed={instructions?.failed ?? null}
            empty={
              !noMemory &&
              groups.length === 0 &&
              shownInstructions.length === 0 &&
              !indexShown &&
              'No matches'
            }
          />
        )}
      </StackList>
    </div>
  );
}

/** A group ("Feedback · 4") that folds away, as the PR overview's sections
 *  do; open until folded, and kept for the session under `id`. */
function GroupSection({
  id,
  label,
  count,
  stackIndex,
  children,
}: {
  id: string;
  label: string;
  count: number;
  /** Its heading's place among the stacked ones. */
  stackIndex: number;
  children: ReactNode;
}) {
  const section = useSectionOpen(id, true);
  return (
    <DetailSection
      title={label}
      summary={String(count)}
      collapsible
      stackIndex={stackIndex}
      {...section}
    >
      {children}
    </DetailSection>
  );
}
