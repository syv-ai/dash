import { z } from 'zod';
import {
  agentNameSchema,
  permissionModeSchema,
  taskEffortSchema,
  taskModelSchema,
} from '@shared/schemas/task';
import { MAX_DIFF_COMMENT_MOVES } from '@shared/diffComments';
import type { PortsTuiToMain } from '@shared/portsTuiProtocol';

/**
 * Entity inputs that reach the database use `z.looseObject`: known fields are
 * checked, unknown keys pass through so no field the persistence layer expects is
 * silently dropped. One-off argument shapes live inline in each handler module.
 */

/** A commit id, full or abbreviated. Hex only: a revision reaches git as a
 *  positional argument, where one starting with `-` would be read as an option
 *  (`diff-tree --output=<path>` writes a file). */
export const shaSchema = z.string().regex(/^[0-9a-f]{4,64}$/i);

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

/** Never opened (matched against diff entries and pruned), so `resolveInsideCwd`
 *  doesn't apply: only the shapes with no meaning here (empty, a null byte) are refused. */
const storedRelPathSchema = z
  .string()
  .min(1, 'must not be empty')
  .refine((p) => !p.includes('\0'), 'must not contain a null byte');

const diffCommentLinesShape = {
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1),
};
const endsAfterStart = (lines: { startLine: number; endLine: number }) =>
  lines.endLine >= lines.startLine;
const ENDS_BEFORE_START = 'must not end before it starts';

/** `diffComments:upsert` — `DiffCommentInput`. */
export const diffCommentInputSchema = z
  .object({
    id: z.string().min(1),
    taskId: z.string().min(1),
    filePath: storedRelPathSchema,
    ...diffCommentLinesShape,
    text: z.string(),
    sent: z.boolean(),
    viewScope: z.string(),
    side: z.enum(['LEFT', 'RIGHT']).optional(),
    replyTo: z.string().nullable().optional(),
    kind: z.enum(['note', 'comment']).optional(),
    commit: z.string().nullable().optional(),
    ifUnchangedSince: z.number().int().min(0).optional(),
    afterRevision: z.number().int().min(0).optional(),
  })
  .refine(endsAfterStart, ENDS_BEFORE_START);

const diffCommentLinesSchema = z
  .object(diffCommentLinesShape)
  .refine(endsAfterStart, ENDS_BEFORE_START);

/** One `DiffCommentMove`: lines a file can have. */
export const diffCommentMoveSchema = z.object({
  id: z.string().min(1),
  from: diffCommentLinesSchema,
  to: diffCommentLinesSchema.nullable(),
});

const anyLinesSchema = z.object({ startLine: z.number(), endLine: z.number() });

/** `diffComments:move` — one task's `DiffCommentMove[]`. Only the shape is
 *  checked here: each move is checked on its own (`diffCommentMoveSchema`),
 *  so one on lines no file has is skipped and the rest of the write stands. */
export const diffCommentMovesSchema = z.object({
  taskId: z.string().min(1),
  moves: z
    .array(z.object({ id: z.string(), from: anyLinesSchema, to: anyLinesSchema.nullable() }))
    .max(MAX_DIFF_COMMENT_MOVES),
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
