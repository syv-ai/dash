export {
  projectsModule,
  selectActiveProject,
  selectActiveProjectTasks,
  selectActiveTask,
  selectProjectHasGit,
  selectTaskById,
  selectTaskByPath,
  useProjects,
} from './projectsStore';
export { onTaskFolderReleased, onTaskTerminalsReleased } from './projectsStore';
export type { TaskTerminalsReleased } from './projectsStore';
export { PROTECTED_HINT } from './protectedTask';
