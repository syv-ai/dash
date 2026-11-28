import type { PermissionMode, PullRequest } from '@shared/types';

/** A task started from a PR (the project page's Pull requests): the modal
 *  opens with the PR's head picked, and `review` enters review mode on the
 *  PR once the task is made. */
export interface TaskFromPr {
  pr: PullRequest;
  review: boolean;
}

/** Project-level prefill for the New Task fields, loaded from .dash/config.json.
 *  Prefill only — sets each field's default value; the user can still change it. */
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
