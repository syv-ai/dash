import { caught } from '@shared/caught';
import { wizardContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { IpcError } from './validate';
import {
  PORTS_FEATURE_ID,
  decideWizardStart,
  isPortsOnboardingRelevant,
  isPortsSetupComplete,
  portsOnboardingStart,
  wizardHost,
} from '@main/wizard';
import { databaseService } from '@main/db';
import { getDrawerTabs } from '@main/services/session';

export function registerWizardIpc(): void {
  implement(wizardContract, {
    'wizard:requestStart': async (_e, payload) => {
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
        dismissed: databaseService.isFeatureDismissed(projectId, featureId),
        relevant: isPortsOnboardingRelevant(payload.cwd),
        engagement,
        force,
      });
      if (!decision.start) return { started: false, reason: decision.reason };
      await host.start(portsOnboardingStart(payload));
      return { started: true };
    },
    'wizard:completed': (_e, q) => q.featureId === PORTS_FEATURE_ID && isPortsSetupComplete(q.cwd),
    'wizard:message': (_e, p) => wizardHost().routeMessage(p.featureId, p.taskId, p.msg),
  });
}

/** Clean up wizard state the previous run left behind:
 *  drawer_tabs rows of kind 'service' whose runner is gone would collide with the
 *  next add's INSERT. */
export function cleanupWizardsAtBoot(): void {
  try {
    getDrawerTabs().sweepEphemeralTabs();
  } catch (err) {
    caught('wizardIpc.sweepTabs', err, "the last run's service tabs stay");
  }
}
