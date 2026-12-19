import { handle, on } from './handle';
import { z } from 'zod';
import { IpcError } from './validate';
import {
  PORTS_FEATURE_ID,
  decideWizardStart,
  isPortsOnboardingRelevant,
  isPortsSetupComplete,
  portsOnboardingStart,
  wizardHost,
} from '@main/wizard';
import { DatabaseService } from '@main/db';
import { getDrawerTabs } from '@main/services/session';
import { portsViewToMainSchema } from './schemas';

export function registerWizardIpc(): void {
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
      if (featureId !== PORTS_FEATURE_ID)
        throw new IpcError(`unknown wizard feature: ${featureId}`, 'NOT_FOUND');
      // A freshly reloaded renderer can request before the reload teardown
      // finishes — wait so isActive doesn't report a wizard that's mid-death.
      await wizardHost().reloadSettled();
      const host = wizardHost();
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
        relevant: isPortsOnboardingRelevant(payload.cwd),
        engagement,
        force,
      });
      if (!decision.start) {
        return {
          success: true,
          data: { started: false as const, reason: decision.reason },
        };
      }
      await host.start(portsOnboardingStart(payload));
      return { success: true, data: { started: true as const } };
    },
  );

  // The renderer's toast controller sends user choices (and exit/close) back
  // here; route them into the matching wizard's channel.
  on(
    'wizard:message',
    [z.looseObject({ featureId: z.string(), taskId: z.string(), msg: portsViewToMainSchema })],
    (_e, p) => wizardHost().routeMessage(p.featureId, p.taskId, p.msg),
  );

  handle(
    'wizard:completed',
    [z.looseObject({ featureId: z.string(), cwd: z.string() })],
    async (_e, q) => ({
      success: true,
      data: q.featureId === PORTS_FEATURE_ID && isPortsSetupComplete(q.cwd),
    }),
  );
}

/** Clean up wizard state the previous run left behind:
 *  drawer_tabs rows of kind 'service' whose runner is gone would collide with the
 *  next add's INSERT. */
export function cleanupWizardsAtBoot(): void {
  try {
    getDrawerTabs().sweepEphemeralTabs();
  } catch (err) {
    console.warn('[wizardIpc] sweepEphemeralTabs failed:', err);
  }
}
