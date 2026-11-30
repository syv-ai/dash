import React, { useState } from 'react';
import { useResource } from '@renderer/platform';
import { useAdoConnection } from './useAdoConnection';
import { adoConfig, adoKeptLine } from './adoConfig';
import { AdoFormFields, AdoTestResult } from './AdoFormFields';
import { Button, useModalClose } from '@renderer/ui/primitives';
import { Dialog, DialogBody, DialogFooter, DialogHeader, FormSection } from '@renderer/ui/blocks';

interface AdoSetupModalProps {
  projectId: string;
  organizationUrl: string;
  project: string;
  onClose: () => void;
}

export function AdoSetupModal(props: AdoSetupModalProps) {
  return (
    <Dialog size="md" onClose={props.onClose}>
      <AdoSetupBody
        projectId={props.projectId}
        organizationUrl={props.organizationUrl}
        project={props.project}
        onClose={props.onClose}
      />
    </Dialog>
  );
}

interface AdoSetupBodyProps {
  projectId: string;
  organizationUrl: string;
  project: string;
  /** A save kept in the keychain closes the modal by calling the parent's
   *  onClose directly (skipping the fade-out animation), which is fine here
   *  because the parent immediately unmounts on success. */
  onClose: () => void;
}

function AdoSetupBody({ projectId, organizationUrl, project, onClose }: AdoSetupBodyProps) {
  const close = useModalClose();
  // A token kept only until Dash quits stays on screen until the person has read so.
  const [keptForSession, setKeptForSession] = useState(false);
  const reconnecting = useResource(adoConfig, projectId).data != null;
  // No `savedToken`: it always asks for one, as reconnecting means the saved one doesn't work.
  const conn = useAdoConnection({
    projectId,
    initialOrgUrl: organizationUrl,
    initialProject: project,
    onSaved: (tokenKept) => (tokenKept === 'session' ? setKeptForSession(true) : onClose()),
  });

  if (keptForSession) {
    return (
      <>
        <DialogHeader title="Azure DevOps connected" hint={adoKeptLine('session')} />
        <DialogFooter>
          <Button onClick={close}>Done</Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <DialogHeader
        title={reconnecting ? 'Reconnect Azure DevOps' : 'Connect Azure DevOps'}
        hint="This project's remote is on Azure DevOps. Add a personal access token to see its pull requests and link work items to tasks."
      />
      <DialogBody>
        <FormSection>
          <AdoFormFields state={conn} autoFocusPat />
        </FormSection>
        <AdoTestResult result={conn.testResult} />
      </DialogBody>
      <DialogFooter
        start={
          <Button
            variant="secondary"
            disabled={!conn.canSubmit || conn.testing}
            onClick={() => void conn.handleTest()}
          >
            {conn.testing ? 'Testing…' : 'Test connection'}
          </Button>
        }
      >
        <Button variant="ghost" onClick={close}>
          Skip
        </Button>
        <Button disabled={!conn.canSubmit || conn.saving} onClick={() => void conn.handleSave()}>
          {conn.saving ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </>
  );
}
