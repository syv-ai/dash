import { WizardHost } from './WizardHost';

let host: WizardHost | null = null;

/** The wizard host, created on first use (its UI is a persistent renderer toast). */
export function wizardHost(): WizardHost {
  if (!host) host = new WizardHost();
  return host;
}
