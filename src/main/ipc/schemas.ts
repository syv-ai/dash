import { z } from 'zod';
import {
  agentNameSchema,
  permissionModeSchema,
  taskEffortSchema,
  taskModelSchema,
} from '@shared/schemas/task';
import type { PortsTuiToMain } from '@shared/portsTuiProtocol';

/**
 * Reusable zod schemas for domain objects crossing the IPC boundary.
 *
 * Entity inputs that flow into the database use `z.looseObject` (passthrough):
 * required fields are enforced and known fields are type-checked, but unknown
 * keys pass through untouched so we never silently drop a field the persistence
 * layer expects. File-specific argument shapes are defined inline in each
 * handler module; this file holds only the heavily-reused domain types.
 */

/** A single linked issue / work item (`LinkedItem`). Passthrough: the
 *  provider-specific extras are renderer-built and reflected back as-is. */
const linkedItemCommon = { id: z.number(), title: z.string(), url: z.string() };
const linkedItemSchema = z.discriminatedUnion('provider', [
  z.looseObject({ ...linkedItemCommon, provider: z.literal('github') }),
  z.looseObject({
    ...linkedItemCommon,
    provider: z.literal('ado'),
    type: z.string(),
    state: z.string(),
  }),
]);

/** `db:saveProject` — `Partial<Project> & { name: string; path: string }`. */
export const projectInputSchema = z.looseObject({
  id: z.string().optional(),
  name: z.string(),
  path: z.string(),
  isGitRepo: z.boolean().optional(),
  gitRemote: z.string().nullable().optional(),
  gitBranch: z.string().nullable().optional(),
  baseRef: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

/** `db:saveTask` —
 *  `Partial<Task> & { projectId: string; name: string; branch: string; path: string }`. */
export const taskInputSchema = z.looseObject({
  id: z.string().optional(),
  projectId: z.string(),
  name: z.string(),
  branch: z.string(),
  path: z.string(),
  status: z.enum(['idle', 'active']).optional(),
  useWorktree: z.boolean().optional(),
  permissionMode: permissionModeSchema.optional(),
  model: taskModelSchema.optional(),
  branchCreatedByDash: z.boolean().optional(),
  linkedItems: z.array(linkedItemSchema).nullable().optional(),
  contextPrompt: z.string().nullable().optional(),
  archivedAt: z.string().nullable().optional(),
  dashAccess: z.boolean().optional(),
  parentTaskId: z.string().nullable().optional(),
  sortOrder: z.number().optional(),
  totalTokens: z.number().optional(),
  totalCostUsd: z.number().optional(),
  tokensBackfilledAt: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

const createTaskCommon = {
  projectId: z.string(),
  name: z.string().min(1),
  permissionMode: permissionModeSchema,
  model: taskModelSchema,
  linkedItems: z.array(linkedItemSchema).optional(),
  contextPrompt: z.string().optional(),
  dashAccess: z.boolean().optional(),
  extraArgs: z.string().optional(),
  addDirs: z.array(z.string()).optional(),
  effort: taskEffortSchema.nullable().optional(),
  agent: agentNameSchema.nullable().optional(),
  env: z.record(z.string(), z.string()).optional(),
  denyInsteadOfPrompting: z.boolean().optional(),
  protected: z.boolean().optional(),
  parentTaskId: z.string().nullable().optional(),
};

/** `task:create` — `CreateTaskInput` (one variant per task kind). */
export const createTaskInputSchema = z.discriminatedUnion('kind', [
  z.looseObject({
    ...createTaskCommon,
    kind: z.literal('worktree-new-branch'),
    baseRef: z.string(),
    pushRemote: z.boolean(),
  }),
  z.looseObject({
    ...createTaskCommon,
    kind: z.literal('worktree-existing'),
    branch: z.string(),
    updateFromRemote: z.boolean().optional(),
  }),
  z.looseObject({
    ...createTaskCommon,
    kind: z.literal('in-place-checkout'),
    branch: z.string(),
    updateFromRemote: z.boolean().optional(),
  }),
  z.looseObject({ ...createTaskCommon, kind: z.literal('in-place-no-git') }),
]);

/** `task:delete` options — the delete dialog's three checkboxes. */
export const deleteTaskOptionsSchema = z.looseObject({
  deleteWorktreeDir: z.boolean().optional(),
  deleteLocalBranch: z.boolean().optional(),
  deleteRemoteBranch: z.boolean().optional(),
});

/** A repo-relative path stored at a write boundary. Unlike the editor's file
 *  paths it is never opened (no `cwd` to resolve against — it's matched against
 *  diff entries and pruned), so `resolveInsideCwd` doesn't apply; the analog
 *  hardening is to reject the path shapes that have no legitimate meaning here:
 *  empty and null-byte-bearing. */
const storedRelPathSchema = z
  .string()
  .min(1, 'must not be empty')
  .refine((p) => !p.includes('\0'), 'must not contain a null byte');

/** `diffComments:upsert` — `DiffCommentInput`. */
export const diffCommentInputSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  filePath: storedRelPathSchema,
  startLine: z.number(),
  endLine: z.number(),
  text: z.string(),
  sent: z.boolean(),
  viewScope: z.string(),
  side: z.enum(['LEFT', 'RIGHT']).optional(),
  replyTo: z.string().nullable().optional(),
  kind: z.enum(['note', 'comment']).optional(),
  commit: z.string().nullable().optional(),
  ifUnchangedSince: z.string().optional(),
});

/** `PortsTuiToMain`: what the ports wizard's toast sends back. */
export const portsTuiToMainSchema = z.union([
  z.object({ type: z.literal('ready'), version: z.number() }),
  z.object({
    type: z.literal('choice'),
    screen: z.literal('onboarding'),
    value: z.enum(['setup', 'not-now', 'not-relevant']),
  }),
  z.object({
    type: z.literal('choice'),
    screen: z.literal('done'),
    value: z.enum(['restart', 'later']),
  }),
  z.object({ type: z.literal('exit'), reason: z.enum(['user', 'shutdown-ack', 'error']) }),
  z.object({ type: z.literal('error'), message: z.string() }),
]) satisfies z.ZodType<PortsTuiToMain>;
