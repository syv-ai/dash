export interface AzureDevOpsWorkItemRef {
  id: number;
  title: string;
  type: string;
  state: string;
  url: string;
}

export interface AzureDevOpsWorkItem {
  id: number;
  title: string;
  state: string;
  type: string;
  url: string;
  assignedTo?: string;
  tags?: string[];
  /** Markdown, as are the text fields below, whichever way Azure DevOps keeps each; only a
   *  single item's read has them (and `parents`), a search leaves them out. */
  description?: string;
  acceptanceCriteria?: string;
  /** A Bug's text in the Agile and CMMI processes, which leave its description empty. */
  reproSteps?: string;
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
