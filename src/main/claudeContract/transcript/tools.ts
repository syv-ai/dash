import { z } from 'zod';

/*
 * What Dash reads of the tools' own data: a call's input, and what it reports
 * (a line's `toolUseResult`). A result doesn't name its tool, so each is known
 * by the keys it has.
 */

const hunksSchema = z.array(
  z.looseObject({
    newStart: z.number().optional().catch(undefined),
    lines: z.array(z.string()),
  }),
);
export type Hunks = z.output<typeof hunksSchema>;
/** What an edit reports. */
export const editSchema = z.looseObject({ structuredPatch: hunksSchema });
/** What a shell command that changed files reports. */
export const shellEditSchema = z.looseObject({
  bashEditDiff: z.looseObject({
    files: z.array(z.looseObject({ filePath: z.string(), hunks: hunksSchema })),
  }),
});

/** What a call that only started a subagent reports. */
export const launchedSchema = z.looseObject({
  status: z.literal('async_launched'),
  agentId: z.string(),
});
/** What a shell command that runs in the background reports. */
export const backgroundedSchema = z.looseObject({ backgroundTaskId: z.string() });
/** What a message to a subagent that had ended reports. */
export const resumedSchema = z.looseObject({ resumedAgentId: z.string() });
/** What TaskStop reports. A shell command stopped by it is told of nowhere else. */
export const stoppedSchema = z.looseObject({ task_id: z.string(), task_type: z.string() });

/** The tool that asks the person questions. */
export const ASK_TOOL = 'AskUserQuestion';
/** The tool that asks leave for a plan. */
export const PLAN_TOOL = 'ExitPlanMode';
/** What Claude asks the person, and what a call that did reports: the answers by question, and what was added to one. */
export const questionsSchema = z.looseObject({
  questions: z.array(z.looseObject({ question: z.string(), header: z.string() })),
});
export const answersSchema = z.looseObject({
  answers: z.record(z.string(), z.string()),
  annotations: z
    .record(z.string(), z.looseObject({ notes: z.string().optional() }))
    .optional()
    .catch(undefined),
});
/** A plan, as it is asked leave for and as it was approved. */
export const planSchema = z.looseObject({ plan: z.string() });

/** What a call that deleted an artifact reports. */
export const artifactDeletedSchema = z.looseObject({
  artifact_delete: z.looseObject({ url: z.string(), deleted: z.boolean() }),
});
