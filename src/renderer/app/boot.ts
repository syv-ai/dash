/**
 * Boot: every store module's `init`, once, in the order listed here, before
 * React renders (`main.tsx`). The contract each `init` keeps is in
 * `platform/module.ts`.
 *
 * A module here is not hot-swapped: `main.tsx` imports this file and accepts
 * no hot update, so Vite reloads the page when a module here, or a `.ts` file
 * one imports, changes. A reload is always safe: main keys what it holds for
 * the page by sender and releases it on navigation.
 */
import { editorModule, editorWidthPx } from '@renderer/features/editor';
import { editorWorkspaceModule } from '@renderer/features/editor/browser';
import { loadEditorGroups } from '@renderer/features/editor/views';
import { sidebarModule, workspaceHostModule } from '@renderer/features/inspector/browser';
import { gitModule } from '@renderer/features/git';
import { ideModule } from '@renderer/features/ide';
import { linksModule } from '@renderer/features/links';
import { tasksModule } from '@renderer/features/tasks';
import { taskSessionModule } from '@renderer/features/tasks/browser';
import { systemHealthModule } from '@renderer/features/systemHealth';
import { notificationsModule } from '@renderer/features/notifications/browser';
import { agentModule } from '@renderer/features/agent';
import { appUpdateModule } from '@renderer/features/appUpdate';
import { claudeUpdateModule } from '@renderer/features/claudeUpdate';
import { tokenStatsModule } from '@renderer/features/usage';
import { sessionsModule, taskSwitcherModule } from '@renderer/features/sidebar';
import { projectCommandsModule, projectViewModule } from '@renderer/features/projects';
import { paletteModule } from '@renderer/features/palette';
import { controlModule } from '@renderer/features/control';
import { filesModule } from '@renderer/features/files';
import { memoryModule } from '@renderer/features/memory';
import { portsModule, wizardToastsModule } from '@renderer/features/ports';
import { WizardScreen } from '@renderer/features/ports/views';
import { expandShellDrawer } from '@renderer/features/terminal/views';
import { shellCommandsModule } from './commands';
import { menuModule } from './menuModel';
import { conversationModule } from '@renderer/features/conversation/browser';
import { commentsModule } from '@renderer/features/comments';
import { commentRangesModule } from '@renderer/features/comments/browser';
import { reviewModule } from '@renderer/features/review';
import { reviewCheckoutModule } from '@renderer/features/review/browser';
import { issuesModule } from '@renderer/features/issues';
import {
  platformModule,
  reportError,
  runInit,
  type StoreModule,
  type Teardown,
} from '@renderer/platform';
import { focus, frameKeysModule, keyboardModule } from '@renderer/state/keyboard';
import { accountsModule } from '@renderer/state/accounts';
import { projectsModule } from '@renderer/state/projects';
import { runtimeModule } from '@renderer/state/runtime';
import { settingsModule } from '@renderer/state/settings';
import { settingsSyncModule } from '@renderer/features/settings/browser';
import { sessionRegistry, terminalModule } from '@renderer/features/terminal/browser';
import { layout, layoutModule } from './layout/layoutStore';
import { caught } from '@shared/caught';

/** The app's boot order. A module's `after` must all sit above it. */
export const BOOT_ORDER: readonly StoreModule[] = [
  platformModule,
  settingsModule,
  accountsModule,
  projectsModule,
  keyboardModule,
  frameKeysModule,
  runtimeModule,
  settingsSyncModule,
  ideModule,
  terminalModule,
  filesModule,
  gitModule,
  commentsModule,
  commentRangesModule,
  reviewModule,
  reviewCheckoutModule,
  issuesModule,
  editorModule,
  linksModule,
  editorWorkspaceModule,
  workspaceHostModule,
  layoutModule({
    focusPane: (id) => void focus.to(id),
    healFocus: focus.heal,
    focusDrawer: (id) => sessionRegistry.focusActive(id, 'drawer'),
    expandShellDrawer,
    loadEditor: loadEditorGroups,
    editorWidthPx,
  }),
  sidebarModule({ showNarrow: layout.actions.showNarrowIfRailed }),
  tasksModule,
  taskSessionModule,
  sessionsModule,
  taskSwitcherModule,
  projectCommandsModule,
  projectViewModule,
  paletteModule,
  systemHealthModule,
  portsModule,
  memoryModule,
  agentModule,
  conversationModule,
  appUpdateModule,
  claudeUpdateModule,
  tokenStatsModule,
  controlModule,
  notificationsModule,
  wizardToastsModule(WizardScreen),
  shellCommandsModule(layout.actions),
  menuModule,
];

/** The primitives gallery's order (`?gallery`, no main process): only what a primitive can depend on. */
export const GALLERY_ORDER: readonly StoreModule[] = [platformModule, settingsModule];

/** What is wrong with a boot order: a name used twice, or an `after` that does not come first. */
export function orderProblems(modules: readonly StoreModule[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const { name, after = [] } of modules) {
    if (seen.has(name)) problems.push(`${name} is listed twice`);
    for (const dependency of after) {
      if (!seen.has(dependency)) problems.push(`${name} must come after ${dependency}`);
    }
    seen.add(name);
  }
  return problems;
}

/** A failed init is reported with its module's name; the app carries on without that module. */
function reportInitFailure(module: string, error: unknown): void {
  console.error(`[boot] ${module} failed to start`, error);
  reportError(`boot.${module}`, error);
}

let booted = false;
let started: string[] = [];

/** The modules whose `init` ran in the current boot, in order: for the CDP smoke script. */
export const startedModules = (): readonly string[] => started;

/**
 * Run each module's `init` in order; the returned teardown runs theirs in
 * reverse. Throws if already booted or the order is wrong; an `init` that
 * throws is reported and torn down, and the rest still start.
 */
export function boot(modules: readonly StoreModule[] = BOOT_ORDER): Teardown {
  if (booted) throw new Error('boot: already booted; run the teardown first');
  const problems = orderProblems(modules);
  if (problems.length > 0) throw new Error(`boot: ${problems.join('; ')}`);
  booted = true;
  started = [];

  const teardowns: Array<{ name: string; stop: Teardown }> = [];
  for (const module of modules) {
    try {
      teardowns.push({ name: module.name, stop: runInit(module.init) });
      started.push(module.name);
    } catch (error) {
      reportInitFailure(module.name, error);
    }
  }

  return () => {
    if (!booted) return;
    booted = false;
    started = [];
    for (const { name, stop } of teardowns.reverse()) {
      try {
        stop();
      } catch (error) {
        caught('boot.stop', error, `${name} failed to stop`);
      }
    }
  };
}
