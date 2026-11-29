import React, { useState } from 'react';
import { AdoConnectionForm } from './vcs/ado/AdoConnectionForm';
import { isAdoRemote } from '@shared/urls';
import type { Project } from '@shared/types';
import { Button, useModalClose } from '@renderer/ui/primitives';
import { Dialog, DialogBody, DialogFooter, DialogHeader, FormSection } from '@renderer/ui/blocks';
import { ConfigureForm } from './ConfigureForm';
import {
  configToValues,
  localToValues,
  localValuesOk,
  valuesToConfig,
  valuesToLocal,
  type ConfigureValues,
  type LocalValues,
} from './configureValues';
import { LocalDefaultsForm } from './LocalDefaultsForm';
import { ipc, toast, useResource } from '@renderer/platform';
import { nextOpening, projectSettings, type ProjectSettingsLoad } from './resources';

interface ProjectSettingsModalProps {
  project: Project;
  onClose: () => void;
  onRename: (id: string, name: string) => void;
}

export function ProjectSettingsModal({ project, onClose, onRename }: ProjectSettingsModalProps) {
  return (
    <Dialog size="md" onClose={onClose}>
      <ProjectSettingsBody project={project} onRename={onRename} />
    </Dialog>
  );
}

type BodyProps = Omit<ProjectSettingsModalProps, 'onClose'>;

/**
 * Each opening reads the project's files afresh (`projectSettings`, keyed by
 * the opening) and seeds its drafts from that read once: never from another
 * project's or an earlier opening's (`keepPrevious` off).
 */
function ProjectSettingsBody({ project, onRename }: BodyProps) {
  const [opening] = useState(nextOpening);
  const loaded = useResource(projectSettings, { path: project.path, opening }).data;
  return (
    <ProjectSettingsForm
      key={loaded ? 'loaded' : 'loading'}
      project={project}
      onRename={onRename}
      loaded={loaded}
    />
  );
}

function ProjectSettingsForm({
  project,
  onRename,
  loaded,
}: BodyProps & { loaded: ProjectSettingsLoad | undefined }) {
  const close = useModalClose();
  // Until the files are read there is nothing to edit.
  const [value, setValue] = useState<ConfigureValues | null>(() =>
    loaded
      ? configToValues(loaded.shared, {
          name: project.name,
          baseRef: project.baseRef ?? 'origin/main',
        })
      : null,
  );
  const [local, setLocal] = useState<LocalValues | null>(() =>
    loaded ? localToValues(loaded.local) : null,
  );
  const ignored = loaded?.shared?.ignoredLocalOnlyKeys ?? [];
  const [saving, setSaving] = useState(false);

  async function save(next: ConfigureValues, own: LocalValues) {
    setSaving(true);
    try {
      if (next.name.trim() && next.name.trim() !== project.name) {
        onRename(project.id, next.name.trim());
      }
      const resp = await ipc().writeWorkspaceConfig({
        projectPath: project.path,
        config: valuesToConfig(next),
      });
      if (!resp.success) {
        toast.error(resp.error || 'Failed to save project config');
        return;
      }
      const localResp = await ipc().writeLocalTaskDefaults({
        projectPath: project.path,
        defaults: valuesToLocal(own),
      });
      if (!localResp.success) {
        toast.error(localResp.error || 'Failed to save your own project settings');
        return;
      }
      toast.success('Project settings saved');
      close();
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DialogHeader title="Project settings" description={project.path} />
      <DialogBody>
        {value && <ConfigureForm value={value} onChange={setValue} />}
        {local && <LocalDefaultsForm value={local} onChange={setLocal} ignored={ignored} />}
        {isAdoRemote(project.gitRemote) && (
          <FormSection title="Azure DevOps">
            <AdoConnectionForm projectId={project.id} />
          </FormSection>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={!value || !local || !localValuesOk(local) || saving}
          onClick={() => value && local && void save(value, local)}
        >
          Save
        </Button>
      </DialogFooter>
    </>
  );
}
