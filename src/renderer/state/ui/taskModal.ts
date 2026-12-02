import type { PermissionMode } from '@shared/types';
import type { PullRequest } from '@shared/pr';

/** A task started from a PR (the project page's Pull requests): the modal
 *  opens with the PR's head picked, and `review` enters review mode on the
 *  PR once the task is made. */
export interface TaskFromPr {
  pr: PullRequest;
  review: boolean;
}

/** Project-level defaults for the New Task fields, from .dash/config.json. */
export interface TaskModalDefaults {
  baseRef?: string;
  permissionMode?: PermissionMode;
  useWorktree?: boolean;
  contextPrompt?: string;
  dashAccess?: boolean;
  /** From `.dash/config.local.json` only. */
  extraArgs?: string;
  /** From `.dash/config.local.json` only. */
  addDirs?: string[];
}
