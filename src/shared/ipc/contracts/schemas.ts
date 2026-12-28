import { z } from 'zod';
import {
  agentNameSchema,
  permissionModeSchema,
  taskEffortSchema,
  taskModelSchema,
} from '../../schemas/task';
import { MAX_DIFF_COMMENT_MOVES, type DiffCommentInput } from '../../diffComments';
import { SEARCH_MAX_CHARS, SEARCH_MIN_CHARS } from '../../search';
import { TASKS_UNDER_CHOICES, type CreateTaskInput, type ProjectInput } from '../../types';

/**
 * Entity inputs that reach the database use `z.looseObject`: known fields are
 * checked, unknown keys pass through so no field the persistence layer expects is
 * silently dropped. One-off argument shapes live in their domain's contract.
 */

/** A commit id, full or abbreviated. Hex only: a revision reaches git as a
 *  positional argument, where one starting with `-` would be read as an option
 *  (`diff-tree --output=<path>` writes a file). */
export const shaSchema = z.string().regex(/^[0-9a-f]{4,64}$/i);

/** A forge call's project and the checkout it runs git in: main picks the provider from the project's remote. */
export const projectCheckoutShape = { projectId: z.string(), cwd: z.string() };

/** A single linked issue / work item (`LinkedItem`). Passthrough: the
 *  provider-specific extras are renderer-built and reflected back as-is. */
const linkedItemCommon = { id: z.number().int().positive(), title: z.string(), url: z.string() };
const linkedItemSchema = z.discriminatedUnion('provider', [
  z.looseObject({ ...linkedItemCommon, provider: z.literal('github') }),
  z.looseObject({
    ...linkedItemCommon,
    provider: z.literal('ado'),
    type: z.string(),
    state: z.string(),
  }),
]);

const projectFields = {
  isGitRepo: z.boolean().optional(),
  gitRemote: z.string().nullable().optional(),
  gitBranch: z.string().nullable().optional(),
  baseRef: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
};

/** `project:save`: a new project, or an update by id. */
export const projectInputSchema: z.ZodType<ProjectInput, ProjectInput> = z.union([
  z.looseObject({
    id: z.undefined().optional(),
    name: z.string(),
    path: z.string(),
    ...projectFields,
  }),
  z.looseObject({
    id: z.string().min(1),
    name: z.string().optional(),
    path: z.string().optional(),
    ...projectFields,
  }),
]);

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
  remoteControl: z.boolean().optional(),
  parentTaskId: z.string().nullable().optional(),
  copyConversation: z.boolean().optional(),
  account: z.string().min(1).optional(),
};

/** `task:create`: one variant per task kind. */
export const createTaskInputSchema: z.ZodType<CreateTaskInput, CreateTaskInput> =
  z.discriminatedUnion('kind', [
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

/** `task:delete` options: the delete dialog's checkboxes. */
export const deleteTaskOptionsSchema = z.object({
  deleteWorktreeDir: z.boolean().optional(),
  deleteLocalBranch: z.boolean().optional(),
  deleteRemoteBranch: z.boolean().optional(),
  tasksUnder: z.enum(TASKS_UNDER_CHOICES).optional(),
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

const diffCommentLinesSchema = z
  .object(diffCommentLinesShape)
  .refine(endsAfterStart, ENDS_BEFORE_START);

const noLinesSchema = z.object({ startLine: z.null(), endLine: z.null() });

/** `diffComments:upsert` — `DiffCommentInput`: on lines of its file, or on
 *  the file as a whole (both lines null). */
export const diffCommentInputSchema: z.ZodType<DiffCommentInput, DiffCommentInput> = z.intersection(
  z.object({
    id: z.string().min(1),
    taskId: z.string().min(1),
    filePath: storedRelPathSchema,
    text: z.string(),
    sent: z.boolean(),
    viewScope: z.string(),
    side: z.enum(['LEFT', 'RIGHT']).optional(),
    replyTo: z.string().nullable().optional(),
    kind: z.enum(['note', 'comment']).optional(),
    commit: z.string().nullable().optional(),
    ifUnchangedSince: z.number().int().min(0).optional(),
    afterRevision: z.number().int().min(0).optional(),
  }),
  z.union([diffCommentLinesSchema, noLinesSchema]),
);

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

/** What a search box sends main: short ones match nearly everything, so the renderer filters those itself. */
export const searchQuery = z.string().min(SEARCH_MIN_CHARS).max(SEARCH_MAX_CHARS);
