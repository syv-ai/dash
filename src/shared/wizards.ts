import type { WizardFeatureId } from './wizardProtocol';

/** A wizard the drawer dropdown can launch, with its human-facing label. */
export interface WizardMeta {
  id: WizardFeatureId;
  label: string;
}

/**
 * Wizards offered in the drawer "+" dropdown. A new one also needs its id in
 * `WIZARD_FEATURE_IDS` and its registration in main.
 */
export const WIZARDS: WizardMeta[] = [{ id: 'ports', label: 'Service management' }];
