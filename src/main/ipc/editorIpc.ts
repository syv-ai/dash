import { handle } from './handle';
import { z } from 'zod';
import path from 'path';
import { shaSchema } from './schemas';
import type { WatchTopicDef } from './watchIpc';
import {
  listCommitFiles,
  listCommits,
  listCommitTree,
  listWorkingTree,
  unwatchWorkingTree,
  watchWorkingTree,
} from '@main/services/git';
import {
  blameFile,
  listDirectory,
  outsideRoots,
  readAgainstBase,
  readCommitFile,
  readPreviewImages,
  readWorking,
  writeWorking,
} from '@main/services/editor';

/** Which tree `editor:listRepoFiles` lists: the working copy or a commit's. */
const repoSourceSchema = z.discriminatedUnion('kind', [
  z.looseObject({ kind: z.literal('working') }),
  z.looseObject({ kind: z.literal('commit'), hash: shaSchema }),
]);

/** Entries under `cwd` coming, going or renamed (`editor:treeChanged`), watched while the page holds the folder. */
export const treeWatch: WatchTopicDef<'tree'> = {
  key: ({ cwd }) => `tree:${cwd}`,
  start: ({ cwd }) => {
    watchWorkingTree(cwd);
    return () => unwatchWorkingTree(cwd);
  },
};

export function registerEditorIpc(): void {
  handle(
    'editor:readWorking',
    [z.looseObject({ cwd: z.string(), filePath: z.string(), ref: z.enum(['HEAD', 'index']) })],
    async (_event, args) => ({
      success: true,
      data: await readWorking(args.cwd, args.filePath, args.ref),
    }),
  );

  handle(
    'editor:readCommit',
    [
      z.looseObject({
        cwd: z.string(),
        filePath: z.string(),
        hash: shaSchema,
        base: shaSchema.optional(),
      }),
    ],
    async (_event, args) => ({
      success: true,
      data: await readCommitFile(args.cwd, args.filePath, args.hash, args.base),
    }),
  );

  handle(
    'editor:blame',
    [z.looseObject({ cwd: z.string(), filePath: z.string(), ref: shaSchema.nullable() })],
    async (_event, args) => ({
      success: true,
      data: { lines: await blameFile(args.cwd, args.filePath, args.ref) },
    }),
  );

  handle(
    'editor:writeWorking',
    [
      z.looseObject({
        cwd: z.string(),
        filePath: z.string(),
        content: z.string(),
        expectedMtimeMs: z.number(),
        expectedSizeBytes: z.number(),
      }),
    ],
    async (_event, args) => ({
      success: true,
      data: await writeWorking(args.cwd, args.filePath, args.content, {
        mtimeMs: args.expectedMtimeMs,
        sizeBytes: args.expectedSizeBytes,
      }),
    }),
  );

  handle(
    'editor:listCommits',
    [
      z.looseObject({
        cwd: z.string(),
        limit: z.number().optional(),
        range: z.object({ base: shaSchema, head: shaSchema }).optional(),
      }),
    ],
    async (_event, args) => ({
      success: true,
      data: await listCommits(args.cwd, { limit: args.limit, range: args.range }),
    }),
  );

  handle(
    'editor:listFilesInCommit',
    [z.looseObject({ cwd: z.string(), hash: shaSchema, base: shaSchema.optional() })],
    async (_event, args) => ({
      success: true,
      data: await listCommitFiles(args.cwd, args.hash, args.base),
    }),
  );

  handle(
    'editor:listRepoFiles',
    [z.looseObject({ cwd: z.string(), source: repoSourceSchema })],
    async (_event, args) => ({
      success: true,
      data:
        args.source.kind === 'working'
          ? await listWorkingTree(args.cwd)
          : await listCommitTree(args.cwd, args.source.hash),
    }),
  );

  handle(
    'editor:readImages',
    [z.looseObject({ cwd: z.string(), paths: z.array(z.string()) })],
    async (_event, args) => {
      const outside = args.paths.some((p) => path.isAbsolute(p))
        ? await outsideRoots(args.cwd)
        : [];
      return { success: true, data: await readPreviewImages(args.cwd, args.paths, outside) };
    },
  );

  handle(
    'editor:listDir',
    [z.looseObject({ cwd: z.string(), dirPath: z.string() })],
    async (_event, args) => ({
      success: true,
      data: await listDirectory(args.cwd, args.dirPath),
    }),
  );

  handle(
    'editor:readAgainstBase',
    [z.looseObject({ cwd: z.string(), filePath: z.string(), base: shaSchema })],
    async (_event, args) => ({
      success: true,
      data: await readAgainstBase(args.cwd, args.filePath, args.base),
    }),
  );
}
