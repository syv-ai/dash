/**
 * Features the renderer auto-offers on task switch (via wizard:requestStart).
 * Main starts any other flow itself (the ports setup flow, started by migrate).
 */
export const WIZARD_FEATURE_IDS = ['ports'] as const;
export type WizardFeatureId = (typeof WIZARD_FEATURE_IDS)[number];

/** A wizard the drawer dropdown can launch, with its human-facing label. */
export interface WizardMeta {
  id: WizardFeatureId;
  label: string;
}

/** Wizards offered in the drawer "+" dropdown. */
export const WIZARDS: WizardMeta[] = [{ id: 'ports', label: 'Service management' }];
