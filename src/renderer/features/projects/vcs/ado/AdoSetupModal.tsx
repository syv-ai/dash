import React, { useState } from 'react';
import type { AdoConnection } from '@shared/types';
import { useResource } from '@renderer/platform';
import { useAdoConnection } from './useAdoConnection';
import { adoConfig, adoKeptLine, adoReadOnlyLine, useAdoConnectionsWritable } from './adoConfig';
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
  const writable = useAdoConnectionsWritable();
  return (
    <Dialog size="md" onClose={props.onClose}>
      {/* A neutral header until main says whether a save may go through: no editable flash. */}
      {writable === undefined && <DialogHeader title="Azure DevOps" />}
      {writable === false && <ReadOnlyBody projectId={props.projectId} />}
      {writable && (
        <AdoSetupBody
          projectId={props.projectId}
          organizationUrl={props.organizationUrl}
          project={props.project}
          onClose={props.onClose}
        />
      )}
    </Dialog>
  );
}

/** A dev run on the installed app's data: where to connect instead, as no save here may touch its tokens. */
function ReadOnlyBody({ projectId }: { projectId: string }) {
  const close = useModalClose();
  const saved = useResource(adoConfig, projectId).data;
  return (
    <>
      <DialogHeader title={header(saved).title} hint={adoReadOnlyLine(saved?.tokenKept)} />
      <DialogFooter>
        <Button onClick={close}>Done</Button>
      </DialogFooter>
    </>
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
  // Undefined while the saved connection loads: a neutral header until then, no Connect→Reconnect flip.
  const saved = useResource(adoConfig, projectId).data;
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
      <DialogHeader {...header(saved)} />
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

function header(saved: AdoConnection | null | undefined): { title: string; hint?: string } {
  if (saved === undefined) return { title: 'Azure DevOps' };
  return saved
    ? {
        title: 'Reconnect Azure DevOps',
        hint: "Dash can't use this project's saved token. Enter a new personal access token to see its pull requests and link work items to tasks, or remove the token in Project settings to use the Azure CLI's login.",
      }
    : {
        title: 'Connect Azure DevOps',
        hint: "This project's remote is on Azure DevOps. Add a personal access token to see its pull requests and link work items to tasks: Dash uses it in place of the Azure CLI's login.",
      };
}
