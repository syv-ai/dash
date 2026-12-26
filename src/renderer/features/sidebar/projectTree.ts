/*
 * The Projects view as the shared tree's rows (`ui/Tree`), pure: each project,
 * its tasks while it is open (those under a main task a level in, while that
 * is open), then its other sessions and archived tasks; archived projects last.
 */
import type { Project, Task } from '@shared/types';
import { groupTasks } from '@shared/mainTask';
import type { TreeNode } from '@renderer/lib';
import { selectArchivedTasks, selectLiveTasks, selectTasksLoaded } from '@renderer/state/projects';

export type ProjectTreeRow = TreeNode &
  (
    | { kind: 'project'; project: Project; tasks: Task[] }
    | {
        kind: 'task';
        task: Task;
        project: Project;
        /** The main task it is under. */
        main?: Task;
        /** The open tasks under it; with some it is a branch (`open`). */
        under: Task[];
        /** What it is dragged among: the tasks under the same main task, or the top level's. */
        siblings: Task[];
      }
    /** "No tasks yet" under the active project, once its tasks have loaded. */
    | { kind: 'empty'; project: Project }
    /** The project's sessions no task owns (`ForeignSessionsSection`). */
    | { kind: 'sessions'; project: Project }
    | { kind: 'archived'; project: Project; tasks: Task[] }
    | { kind: 'archivedTask'; task: Task }
    | { kind: 'archivedProjects'; projects: Project[] }
    | { kind: 'archivedProject'; project: Project }
    /** "Add a project to start", with none listed. */
    | { kind: 'noProjects' }
    /** Room after an open project's rows. */
    | { kind: 'gap' }
  );

export interface ProjectTreeInput {
  projects: Project[];
  tasksByProject: Record<string, Task[]>;
  activeProjectId: string | null;
  /** Open projects. */
  openProjects: ReadonlySet<string>;
  /** Main tasks folded shut. */
  foldedMainTasks: ReadonlySet<string>;
  /** Projects whose archived tasks are open. */
  openArchived: ReadonlySet<string>;
  archivedProjects: Project[];
  archivedProjectsOpen: boolean;
  hasOtherSessions: (project: Project) => boolean;
}

const taskNode = (task: Task, depth: number) =>
  ({
    kind: 'task',
    key: `t:${task.id}`,
    depth,
    focusable: true,
    label: task.name,
    task,
  }) as const;

/** The rows on show, in order. */
export function projectTreeRows(input: ProjectTreeInput): ProjectTreeRow[] {
  const rows: ProjectTreeRow[] = [];
  if (input.projects.length === 0) {
    rows.push({ kind: 'noProjects', key: 'none', depth: -1, focusable: false });
  }
  for (const project of input.projects) {
    const tasks = selectLiveTasks(input, project.id);
    const archived = selectArchivedTasks(input, project.id);
    const open = input.openProjects.has(project.id);
    const id = project.id;
    rows.push({
      kind: 'project',
      key: `p:${id}`,
      depth: 0,
      open,
      focusable: true,
      label: project.name,
      project,
      tasks,
    });
    if (!open) continue;
    const groups = groupTasks(tasks);
    const topLevel = groups.map((g) => g.task);
    for (const { task, under } of groups) {
      const main = under.length > 0;
      const unfolded = main && !input.foldedMainTasks.has(task.id);
      rows.push({
        ...taskNode(task, 1),
        // A branch that is a task too: Enter opens it, only the arrows and its chevron fold it.
        ...(main && { open: unfolded, showable: true }),
        project,
        under,
        siblings: topLevel,
      });
      if (!unfolded) continue;
      for (const child of under) {
        rows.push({ ...taskNode(child, 2), project, main: task, under: [], siblings: under });
      }
    }
    if (tasks.length === 0 && id === input.activeProjectId && selectTasksLoaded(input, id)) {
      rows.push({ kind: 'empty', key: `e:${id}`, depth: 1, focusable: false, project });
    }
    if (input.hasOtherSessions(project)) {
      rows.push({ kind: 'sessions', key: `s:${id}`, depth: 1, focusable: false, project });
    }
    if (archived.length > 0) {
      const archivedOpen = input.openArchived.has(id);
      rows.push({
        kind: 'archived',
        key: `a:${id}`,
        depth: 1,
        open: archivedOpen,
        focusable: true,
        project,
        tasks: archived,
      });
      if (archivedOpen) {
        for (const task of archived) {
          rows.push({
            kind: 'archivedTask',
            key: `at:${task.id}`,
            depth: 2,
            focusable: true,
            label: task.name,
            task,
          });
        }
      }
    }
    rows.push({ kind: 'gap', key: `g:${id}`, depth: 1, focusable: false });
  }
  if (input.archivedProjects.length > 0) {
    const open = input.archivedProjectsOpen;
    rows.push({
      kind: 'archivedProjects',
      key: 'ap',
      depth: 0,
      open,
      focusable: true,
      projects: input.archivedProjects,
    });
    if (open) {
      for (const project of input.archivedProjects) {
        rows.push({
          kind: 'archivedProject',
          key: `ap:${project.id}`,
          depth: 1,
          focusable: true,
          label: project.name,
          project,
        });
      }
    }
  }
  return rows;
}
