import { Archive, Brain, FolderOpen, GitGraph, Link2, Plus, Settings, Trash2 } from 'lucide-react';
import type { Project } from '@shared/types';
import { IdeIcon } from '@renderer/features/ide/views';
import type { MenuParts } from '@renderer/features/tasks/views';
import { copyText, revealInFolder, revealLabel } from '@renderer/platform';
import { usePreferredIde, openInIde } from '@renderer/features/ide';
import { showProjectMemory } from '@renderer/features/memory';
import { askDeleteProject, openProjectSettings } from '@renderer/features/projects';
import { openNewTask, showCommitGraph } from '@renderer/features/tasks';
import { useProjects } from '@renderer/state/projects';

/** A project row's menu items, for its "…" dropdown and its right-click menu alike. */
export function ProjectMenuItems({
  project,
  parts: { Item, Separator },
  withNewTask = false,
}: {
  project: Project;
  parts: MenuParts;
  /** Lead with "New task" (the right-click menu; the row's hover has its own
   *  + beside the "…" menu). */
  withNewTask?: boolean;
}) {
  const { ideId, openLabel } = usePreferredIde();
  return (
    <>
      {withNewTask && (
        <>
          <Item onSelect={() => void openNewTask(project.id)}>
            <Plus size={13} strokeWidth={1.8} />
            New task
          </Item>
          <Separator />
        </>
      )}
      <Item onSelect={() => void openInIde(project.path)}>
        <span className="inline-flex w-3.25 justify-center text-icon">
          <IdeIcon ideId={ideId} />
        </span>
        {openLabel}
      </Item>
      <Item onSelect={() => revealInFolder(project.path)}>
        <FolderOpen size={13} strokeWidth={1.8} />
        {revealLabel()}
      </Item>
      <Item onSelect={() => copyText(project.path, 'path')}>
        <Link2 size={13} strokeWidth={1.8} />
        Copy path
      </Item>
      <Separator />
      {project.isGitRepo && (
        <Item onSelect={() => showCommitGraph(project.id)}>
          <GitGraph size={13} strokeWidth={1.8} />
          Commit graph
        </Item>
      )}
      <Item onSelect={() => openProjectSettings(project.id)}>
        <Settings size={13} strokeWidth={1.8} />
        Project settings
      </Item>
      <Item onSelect={() => void showProjectMemory(project.id)}>
        <Brain size={13} strokeWidth={1.8} />
        Claude memory
      </Item>
      <Separator />
      <Item onSelect={() => void useProjects.getState().archiveProject(project.id)}>
        <Archive size={13} strokeWidth={1.8} />
        Archive project
      </Item>
      <Separator />
      <Item variant="destructive" onSelect={() => void askDeleteProject(project.id)}>
        <Trash2 size={13} strokeWidth={1.8} />
        Delete project
      </Item>
    </>
  );
}
