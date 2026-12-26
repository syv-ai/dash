import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import type { Task } from '@shared/types';
import type { LineRange } from '@shared/lineRange';
import { parseLines, type ShowFileRequest } from '@shared/showFile';
import type { resolveEditorPath } from '@main/services/editor';
import { ControlError, defineCapability, type Registry } from '../registry';
import { ON_TASK, taskIdField } from './fields';
import { assertNotArchived } from './tasks';

export interface ShowCapabilityDeps {
  getTask(id: string): Task | undefined;
  /** The folders besides its worktree a task's editor may open (`editorRoots.ts`). */
  outsideRoots(cwd: string): Promise<string[]>;
  /** The editor's path rule (editorPaths.ts); throws for a path outside the worktree and those folders. */
  resolveEditorPath: typeof resolveEditorPath;
  /** Show the file in the task's editor; false when Dash has no window. */
  show(request: ShowFileRequest): boolean;
}

/** Larger than this, the editor won't show a file's text (`services/editor/editorFiles.ts`). */
const LARGE_FILE_BYTES = 5 * 1024 * 1024;

/**
 * The editor's own rule (`resolveEditorPath`), so `show` opens nothing the
 * person couldn't. Plan files under `~/.claude/plans` are every session's, so they are out.
 */
async function editorPath(
  task: Task,
  filePath: string,
  deps: Pick<ShowCapabilityDeps, 'outsideRoots' | 'resolveEditorPath'>,
  lines: LineRange | null,
): Promise<string> {
  const named = path.resolve(task.path, filePath);
  const outside = await deps.outsideRoots(task.path);
  let abs: string;
  let plain: boolean;
  try {
    ({ abs, plain } = deps.resolveEditorPath(task.path, named, outside, 'read'));
  } catch (err) {
    throw new ControlError(
      403,
      `${filePath} is outside the task's worktree, its scratchpad and its project's memory`,
      undefined,
      { cause: err },
    );
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(abs);
  } catch (err) {
    throw new ControlError(404, `no file at ${filePath}`, undefined, { cause: err });
  }
  if (!stat.isFile()) throw new ControlError(400, `${filePath} is not a file`);
  if (lines && stat.size <= LARGE_FILE_BYTES) {
    const text = fs.readFileSync(abs, 'utf8');
    const count = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
    if (lines.start > count) {
      throw new ControlError(
        400,
        `${filePath} has ${count} lines; --lines starts at ${lines.start}`,
      );
    }
  }
  return plain ? named : path.relative(path.resolve(task.path), named).split(path.sep).join('/');
}

/** Put a file in front of the person, in the task's editor.
 *  It changes nothing on disk, so it never asks permission (`readOnly`). */
export function registerShowCapabilities(registry: Registry, deps: ShowCapabilityDeps): void {
  registry.register(
    defineCapability({
      name: 'show',
      summary:
        "Show a file to the person in the task's editor: Markdown and HTML rendered, anything else as code. An HTML file's scripts run once the person allows it: inline ones only, and the page can't connect to the network or reach files beside it, so inline everything. With --lines, the source scrolled to those lines and highlighting them. The tab is an ordinary one the person can edit; showing the file again reuses it. The file must be in the task's worktree, its scratchpad or its project's memory.",
      input: z.object({
        path: z
          .string()
          .min(1)
          .describe('The file: relative to your working directory, or absolute'),
        lines: z
          .string()
          .refine((v) => parseLines(v) !== null, 'one line (42) or a range (10-20), from 1')
          .optional()
          .describe('A line (42) or a range (10-20) to scroll to and highlight'),
        source: z
          .boolean()
          .optional()
          .describe('A Markdown or HTML file in its source, not rendered'),
        taskId: taskIdField('The task whose editor shows it'),
      }),
      ...ON_TASK,
      cli: { args: ['path'], paths: ['path'] },
      readOnly: true,
      handler: async (_ctx, input) => {
        const task = deps.getTask(input.taskId!)!;
        assertNotArchived(task);
        const lines = input.lines ? parseLines(input.lines) : null;
        const shown = await editorPath(task, input.path, deps, lines);
        const request = { taskId: task.id, path: shown, lines, source: input.source ?? false };
        if (!deps.show(request)) throw new ControlError(409, 'Dash has no window open');
        return { path: shown, ...(lines ? { lines } : {}) };
      },
    }),
  );
}
