import { useRef, useState, type CSSProperties } from 'react';
import { Brain } from 'lucide-react';
import type { Project } from '@shared/types';
import type { ProjectMemory } from '@shared/memory';
import { memoryScope, memorySearchable, openMemoryOutside } from '@renderer/features/memory';
import { MemoryMenu, MemoryPane } from '@renderer/features/memory/views';
import { useListSearch } from '@renderer/state/keyboard';
import { EmptyState } from '@renderer/ui/primitives';
import { SearchToggle, TopRow } from '@renderer/ui/blocks';

/**
 * The project page's Memory: the project's memories read without a task, so
 * none is woken for it. With no task there is no editor to open one in (tabs
 * belong to a task's folder), so a memory opens in the person's own editor.
 */
export function ProjectMemories({
  project,
  memory,
  error,
}: {
  project: Pick<Project, 'id' | 'name' | 'path'>;
  memory: ProjectMemory | null;
  error: string | null;
}) {
  const [query, setQuery] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const keys = useListSearch({ query, onQuery: setQuery, listRef });
  if (error)
    return <EmptyState illustration={Brain} title="Could not read memory" description={error} />;
  if (!memory) return null;
  return (
    <div
      ref={keys.offerRef}
      className="flex h-full min-h-0 max-w-5xl flex-col"
      // The page is on the ground, not a sheet: the headings that stack over rows take its fill.
      style={{ '--sheet-bg': 'var(--color-ground)' } as CSSProperties}
    >
      <TopRow
        start={<p className="type-caption truncate">{memoryScope(project).tooltip}</p>}
        end={<MemoryMenu projectPath={project.path} memory={memory} />}
        tools={
          memorySearchable(memory, []) && (
            // No shortcut: the find chord is the task sidebar's.
            <SearchToggle title="Search memories" {...keys.toggle} shortcut={undefined} />
          )
        }
      />
      <MemoryPane
        surface="project"
        projectId={project.id}
        projectPath={project.path}
        memory={memory}
        emptyHint={memoryScope(project).emptyHint}
        activePath={null}
        onOpenFile={(path) => void openMemoryOutside(memory.dir, path)}
        openLabel="Open in your editor"
        query={query}
        onQuery={setQuery}
        search={{ field: { ...keys.field, shortcut: undefined }, listRef }}
      />
    </div>
  );
}
