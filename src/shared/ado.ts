export interface AzureDevOpsWorkItemRef {
  id: number;
  title: string;
  type: string;
  state: string;
  url: string;
}

/** The states that end a work item in Azure DevOps' default processes; any other is open. */
export const ADO_CLOSED_STATES = ['Closed', 'Removed', 'Done'] as const;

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
