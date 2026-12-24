import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import type { Project } from '@shared/types';
import {
  MIN_AUTO_COMPACT_WINDOW,
  parseAutoCompactWindow,
  type WorkspaceSessionConfig,
  type WorkspaceTaskDefaults,
} from '@shared/workspaceConfig';
import { launchOptionsProblem } from '@shared/launchOptions';
import { normalizeAddDirs } from '@shared/addDirs';

/** projects.configure's changes; undefined keys stay as they are, '' / [] / null clear. */
export interface ProjectConfigPatch {
  appendSystemPrompt?: string;
  extraArgs?: string;
  addDirs?: string[];
  autoCompactWindow?: number | null;
}
import type { GitDetection } from '@main/services/git';
import { ControlError, defineCapability, type Registry } from '../registry';
import { projectAtPath, realPath } from '@main/utils/projectPaths';
import { assertLaunchOptions } from './launchOptionsGate';

export interface ProjectCapabilityDeps {
  getListedProjects(): Project[];
  getProject(id: string): Project | undefined;
  /** The project's `.dash` task defaults (shared + local overlay), if any. */
  taskDefaults(projectPath: string): WorkspaceTaskDefaults | undefined;
  /** The ref a new-branch task starts from when the caller names none (`projectDefaultBranch`). */
  defaultBaseRef(projectPath: string): Promise<string | null>;
  /** The project's session config (`.dash` session, shared + local overlay), if any. */
  sessionConfig(projectPath: string): WorkspaceSessionConfig | undefined;
  /** Change what is given, as Project settings does: the appended system
   *  prompt in config.json, the personal rest in config.local.json. */
  configure(projectPath: string, patch: ProjectConfigPatch): Promise<void>;
  /** A folder's git, as the New Project wizard detects it. */
  detectGit(folderPath: string): Promise<GitDetection>;
  /** The main checkout of the repository `dir` is in, or null (services/git/gitPresence.ts). */
  mainCheckout: (dir: string) => string | null;
  addProject(
    input: Omit<Project, 'id' | 'baseRef' | 'archivedAt' | 'createdAt' | 'updatedAt'>,
  ): Project;
}

/** A project as `projects list` and `projects add` give it. */
async function projectEntry(p: Project, deps: ProjectCapabilityDeps) {
  const defaults = deps.taskDefaults(p.path);
  const session = deps.sessionConfig(p.path);
  return {
    id: p.id,
    name: p.name,
    path: p.path,
    defaultBaseRef: p.isGitRepo ? await deps.defaultBaseRef(p.path) : null,
    dashAccessDefault: defaults?.dashAccess ?? false,
    appendSystemPrompt: session?.appendSystemPrompt ?? null,
    autoCompactWindow: session?.autoCompactWindow ?? null,
    extraArgsDefault: defaults?.extraArgs ?? null,
    addDirsDefault: defaults?.addDirs ?? [],
  };
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function registerProjectCapabilities(registry: Registry, deps: ProjectCapabilityDeps): void {
  registry.register(
    defineCapability({
      name: 'projects.list',
      summary:
        'List the projects open in Dash. Returns each project id, name, path, the base ref new tasks branch from by default, and whether new tasks get Dash access by default.',
      input: z.object({}),
      callers: ['orchestrator'],
      readOnly: true,
      handler: async (ctx) =>
        Promise.all(
          deps
            .getListedProjects()
            .filter((p) => ctx.scope.visibleProjectIds.has(p.id))
            .map((p) => projectEntry(p, deps)),
        ),
    }),
  );

  registry.register(
    defineCapability({
      name: 'projects.add',
      summary:
        'Open a folder on this machine as a Dash project, named after the folder, with no .dash config written. Returns the project as projects list gives it, and added: false when the folder already was one. Refuses a folder inside a project or a worktree of one.',
      input: z.object({
        path: z
          .string()
          .min(1)
          .describe("The folder; a relative path is from dashctl's working directory"),
      }),
      callers: ['orchestrator'],
      readOnly: false,
      cli: { args: ['path'], paths: ['path'] },
      handler: async (_ctx, input) => {
        if (!path.isAbsolute(input.path)) {
          throw new ControlError(400, `path must be absolute: ${input.path}`);
        }
        if (!isDirectory(input.path)) throw new ControlError(400, `no folder at ${input.path}`);
        const folder = realPath(input.path);
        const projects = deps.getListedProjects();
        const owner = projectAtPath(projects, folder, deps.mainCheckout);
        if (owner) {
          const root = realPath(owner.path);
          const name = JSON.stringify(owner.name);
          const archived = owner.archivedAt != null;
          if (root === folder) {
            if (!archived) return { project: await projectEntry(owner, deps), added: false };
            throw new ControlError(
              409,
              `${folder} is the archived project ${name}; restore it in Dash`,
            );
          }
          const how = folder.startsWith(root + path.sep) ? 'inside' : 'a worktree of';
          throw new ControlError(
            409,
            `${folder} is ${how} the ${archived ? 'archived ' : ''}project ${name} (${owner.id})`,
          );
        }
        const git = await deps.detectGit(folder);
        const project = deps.addProject({
          name: path.basename(folder),
          path: folder,
          isGitRepo: git.isGitRepo,
          gitRemote: git.remote,
          gitBranch: git.branch,
        });
        return { project: await projectEntry(project, deps), added: true };
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'projects.configure',
      summary:
        "Change a project's session settings, as Project settings does: the text appended to every task's system prompt (.dash/config.json, shared), and your own compact window and defaults for new tasks' folders and extra arguments (.dash/config.local.json, kept out of git). Only what is given changes; '' clears. Returns the project as projects list gives it. Running sessions take a new appended prompt or compact window when they restart, and a resumed conversation a new prompt only after it compacts.",
      input: z.object({
        projectId: z.string().describe('From `dashctl projects list`'),
        appendSystemPrompt: z
          .string()
          .optional()
          .describe(
            "Added to the end of every task's system prompt (claude --append-system-prompt)",
          ),
        addDir: z
          .array(z.string())
          .optional()
          .describe("New tasks' default folders (claude --add-dir): repeat for more, '' for none"),
        extraArgs: z
          .string()
          .optional()
          .describe("New tasks' default extra claude flags, one shell-quoted line; '' for none"),
        autoCompactWindow: z
          .union([z.string(), z.number()])
          .optional()
          .describe(
            "Tokens at which every task's session compacts (200000, 500k, 1M), over your Claude Code settings; '' leaves it to those",
          ),
      }),
      callers: ['orchestrator'],
      readOnly: false,
      cli: { args: [], paths: ['addDir'] },
      target: { projectId: 'projectId' },
      handler: async (ctx, input) => {
        const project = deps.getProject(input.projectId);
        if (!project) throw new ControlError(404, 'project not found');
        const patch: ProjectConfigPatch = {};
        if (input.appendSystemPrompt !== undefined) {
          patch.appendSystemPrompt = input.appendSystemPrompt;
        }
        if (input.addDir !== undefined) patch.addDirs = normalizeAddDirs(input.addDir);
        if (input.extraArgs !== undefined) patch.extraArgs = input.extraArgs;
        if (input.autoCompactWindow !== undefined) {
          const typed = parseAutoCompactWindow(String(input.autoCompactWindow));
          if (!typed.ok) {
            throw new ControlError(
              400,
              `autoCompactWindow is a token count of ${MIN_AUTO_COMPACT_WINDOW} or more, like 200000, 500k or 1M`,
            );
          }
          patch.autoCompactWindow = typed.window ?? null;
        }
        if (Object.keys(patch).length === 0) {
          throw new ControlError(
            400,
            'nothing to change: give --append-system-prompt, --auto-compact-window, --add-dir or --extra-args',
          );
        }
        const problem = launchOptionsProblem({
          extraArgs: patch.extraArgs,
          addDirs: patch.addDirs,
        });
        if (problem) throw new ControlError(400, problem);
        // Every new task of the project would launch with them: what a task
        // may not give a task, it may not give a project's tasks either.
        assertLaunchOptions(ctx.caller, { extraArgs: patch.extraArgs }, 'Project settings');
        await deps.configure(project.path, patch);
        return projectEntry(project, deps);
      },
    }),
  );
}
