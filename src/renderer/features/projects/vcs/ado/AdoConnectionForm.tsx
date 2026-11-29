import React, { useState } from 'react';
import { useResource } from '@renderer/platform';
import { useAdoConnection } from './useAdoConnection';
import { AdoFormFields, AdoTestResult } from './AdoFormFields';
import { adoConfig, adoForm, removeAdoConfig, type AdoDraft } from './adoConfig';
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
  const { key, initial } = adoForm(projectId, useResource(adoConfig, projectId));
  return <AdoConnectionFields key={key} projectId={projectId} initial={initial} />;
}

function AdoConnectionFields({ projectId, initial }: { projectId: string; initial: AdoDraft }) {
  const [enabled, setEnabled] = useState(initial.configured);
  const [expanded, setExpanded] = useState(false);
  const [configured, setConfigured] = useState(initial.configured);

  const conn = useAdoConnection({
    projectId,
    initialOrgUrl: initial.orgUrl,
    initialProject: initial.project,
    initialPat: initial.pat,
    onSaved: () => setConfigured(true),
  });

  async function handleToggle() {
    if (enabled) {
      await removeAdoConfig(projectId);
      conn.setOrgUrl('');
      conn.setProject('');
      conn.setPat('');
      conn.setTestResult(null);
      setConfigured(false);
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
      helperText={enabled && configured ? 'Connected.' : undefined}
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
