import React, { useState } from 'react';
import { useResource } from '@renderer/platform';
import { useAdoConnection } from './useAdoConnection';
import { AdoFormFields, AdoTestResult } from './AdoFormFields';
import type { AdoConnection } from '@shared/types';
import {
  adoConfig,
  adoConnectionsWritable,
  adoForm,
  adoKeptLine,
  adoReadOnlyLine,
  hasSavedToken,
  removeAdoConfig,
  type AdoDraft,
} from './adoConfig';
import { Button } from '@renderer/ui/primitives';
import { SwitchField } from '@renderer/ui/blocks';

interface AdoConnectionFormProps {
  projectId: string;
}

/**
 * The project's connection, its draft seeded once from that project's config
 * (`keepPrevious` off: another project's PAT must never be saved here), keyed
 * as `adoForm` says.
 */
export function AdoConnectionForm({ projectId }: AdoConnectionFormProps) {
  const config = useResource(adoConfig, projectId);
  const writable = useResource(adoConnectionsWritable, 'app').data;
  const { key, initial } = adoForm(projectId, config);
  // Nothing until main says whether a save may go through: no editable flash.
  if (writable === undefined) return null;
  if (!writable) {
    return (
      <SwitchField
        label="Link work items"
        hint="Link Azure DevOps work items to tasks."
        helperText={adoReadOnlyLine(config.data?.tokenKept)}
        checked={config.data != null}
        onCheckedChange={() => {}}
        locked
      />
    );
  }
  return (
    <AdoConnectionFields key={key} projectId={projectId} initial={initial} saved={config.data} />
  );
}

interface AdoConnectionFieldsProps {
  projectId: string;
  initial: AdoDraft;
  /** The saved connection, read live: a save changes it. */
  saved: AdoConnection | null | undefined;
}

function AdoConnectionFields({ projectId, initial, saved }: AdoConnectionFieldsProps) {
  const tokenKept = saved?.tokenKept;
  const [enabled, setEnabled] = useState(initial.configured);
  // A token Dash can't read opens on the fields, to enter it again.
  const [expanded, setExpanded] = useState(tokenKept === 'unreadable');

  const conn = useAdoConnection({
    projectId,
    initialOrgUrl: initial.orgUrl,
    initialProject: initial.project,
    savedTokenOrg: saved && hasSavedToken(saved.tokenKept) ? saved.organizationUrl : null,
  });

  async function handleToggle() {
    if (enabled) {
      await removeAdoConfig(projectId);
      conn.setOrgUrl('');
      conn.setProject('');
      conn.setPat('');
      conn.setTestResult(null);
      setExpanded(false);
      setEnabled(false);
    } else {
      setEnabled(true);
      setExpanded(true);
    }
  }

  return (
    <SwitchField
      label="Link work items"
      hint="Link Azure DevOps work items to tasks. Turning it on asks for a personal access token."
      helperText={enabled && tokenKept ? adoKeptLine(tokenKept) : undefined}
      checked={enabled}
      onCheckedChange={() => void handleToggle()}
    >
      {enabled && !expanded && (
        <div>
          <Button variant="ghost" size="sm" onClick={() => setExpanded(true)}>
            Edit connection
          </Button>
        </div>
      )}
      {enabled && expanded && (
        <div className="grid gap-3">
          <AdoFormFields state={conn} />
          <AdoTestResult result={conn.testResult} />
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!conn.canSubmit || conn.testing}
              onClick={() => void conn.handleTest()}
            >
              {conn.testing ? 'Testing…' : 'Test connection'}
            </Button>
            <Button
              size="sm"
              disabled={!conn.canSubmit || conn.saving}
              onClick={() => void conn.handleSave()}
            >
              {conn.saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      )}
    </SwitchField>
  );
}
