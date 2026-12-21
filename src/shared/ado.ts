export interface AzureDevOpsWorkItemRef {
  id: number;
  title: string;
  type: string;
  state: string;
  url: string;
}

/** A work item's text fields that Azure DevOps keeps as HTML or Markdown. */
export type AdoTextField = 'description' | 'acceptanceCriteria' | 'reproSteps';

export interface AzureDevOpsWorkItem {
  id: number;
  title: string;
  state: string;
  type: string;
  url: string;
  assignedTo?: string;
  tags?: string[];
  description?: string;
  acceptanceCriteria?: string;
  /** A Bug's text in the Agile and CMMI processes, which leave its description empty. */
  reproSteps?: string;
  /** Which of the text fields above are Markdown (Azure DevOps' `multilineFieldsFormat`); the rest are HTML. */
  markdownFields?: AdoTextField[];
  parents?: AzureDevOpsWorkItemRef[];
}

export interface AzureDevOpsConfig {
  organizationUrl: string;
  project: string;
  pat: string;
}

/** Where a saved connection's PAT is kept: the OS keychain, this run's memory
 *  (no keychain, so it is gone when Dash quits), or on disk where this Dash
 *  can't decrypt it (another build's or machine's keychain). */
export type AdoTokenKept = 'keychain' | 'session' | 'unreadable';

/** A project's saved connection as the renderer sees it: never its PAT. */
export interface AdoConnection {
  organizationUrl: string;
  project: string;
  tokenKept: AdoTokenKept;
}
