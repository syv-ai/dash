import { handle, on } from './handle';
import { type BrowserWindow } from 'electron';
import { z } from 'zod';
import { errorResponse } from './validate';
import { decideWizardStart, getTuiHost, getWizard } from '@main/wizard';
import { DatabaseService } from '@main/db';
import { initDrawerTabsService } from '@main/services/session';
import type { PortsTuiToMain } from '@shared/portsTuiProtocol';

/** `PortsTuiToMain`: what the ports wizard's toast sends back. */
const portsTuiToMainSchema = z.union([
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

export function registerWizardIpc(opts: { getMainWindow: () => BrowserWindow | null }): void {
  handle(
    'wizard:requestStart',
    [
      z.looseObject({
        featureId: z.string(),
        taskId: z.string(),
        projectId: z.string(),
        taskName: z.string(),
        projectName: z.string(),
        cwd: z.string(),
        force: z.boolean().optional(),
      }),
    ],
    async (_e, payload) => {
      const { featureId, taskId, projectId, force } = payload;
      const wizard = getWizard(featureId);
      if (!wizard) {
        return { success: false as const, error: `unknown wizard feature: ${featureId}` };
      }
      // A freshly reloaded renderer can request before the reload teardown
      // finishes — wait so isActive doesn't report a wizard that's mid-death.
      await getTuiHost().reloadSettled();
      const host = getTuiHost();
      // A project the user snoozed with "Not now" blocks the auto-offer on
      // every task in it (treated like a suppressed engagement) — a forced
      // start from the drawer dropdown still bypasses via `force`.
      const engagement = host.isLive(featureId, taskId)
        ? 'live'
        : host.isActive(featureId, taskId) || host.isProjectSnoozed(featureId, projectId)
          ? 'suppressed'
          : 'none';
      const decision = decideWizardStart({
        dismissed: DatabaseService.isFeatureDismissed(projectId, featureId),
        relevant: !wizard.isRelevant || wizard.isRelevant(payload),
        engagement,
        force,
      });
      if (!decision.start) {
        return {
          success: true as const,
          data: { started: false as const, reason: decision.reason },
        };
      }
      try {
        await host.spawn(wizard.buildSpawn(payload, opts.getMainWindow));
        return { success: true as const, data: { started: true as const } };
      } catch (err) {
        console.error('[wizardIpc] requestStart failed for', featureId, taskId, err);
        return errorResponse(err);
      }
    },
  );

  // The renderer's toast controller sends user choices (and exit/close) back
  // here; route them into the matching wizard's channel.
  on(
    'wizard:message',
    [z.looseObject({ featureId: z.string(), taskId: z.string(), msg: portsTuiToMainSchema })],
    (_e, p) => getTuiHost().routeMessage(p.featureId, p.taskId, p.msg),
  );

  handle(
    'wizard:active',
    [z.looseObject({ featureId: z.string(), taskId: z.string() })],
    async (_e, q) => {
      await getTuiHost().reloadSettled();
      return {
        success: true as const,
        data: getTuiHost().isActive(q.featureId, q.taskId),
      };
    },
  );

  handle(
    'wizard:completed',
    [z.looseObject({ featureId: z.string(), cwd: z.string() })],
    async (_e, q) => {
      const wizard = getWizard(q.featureId);
      return {
        success: true as const,
        data: wizard?.isComplete?.(q.cwd) ?? false,
      };
    },
  );
}

/**
 * Clean up wizard state left behind by the previous run: drawer_tabs rows with
 * kind='service' whose owning runner is gone (the row would otherwise collide
 * with the next add INSERT).
 */
export function cleanupWizardsAtBoot(): void {
  try {
    initDrawerTabsService().sweepEphemeralTabs();
  } catch (err) {
    console.warn('[wizardIpc] sweepEphemeralTabs failed:', err);
  }
}
