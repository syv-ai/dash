import React, { useState } from 'react';
import { AdoConnectionForm } from './vcs/ado/AdoConnectionForm';
import { isAdoRemote } from '@shared/urls';
import type { Project } from '@shared/types';
import { Button, useModalClose } from '@renderer/ui/primitives';
import { Dialog, DialogBody, DialogFooter, DialogHeader, FormSection } from '@renderer/ui/blocks';
import { ProblemText } from '@renderer/ui/components';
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
import { ipc, problemOf, toast, useResource, type Problem } from '@renderer/platform';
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

/** Each opening reads the project's files afresh (`projectSettings`) and seeds
 *  its drafts once: never from another project's or an earlier opening's. */
function ProjectSettingsBody({ project, onRename }: BodyProps) {
  const [opening] = useState(nextOpening);
  const settings = useResource(projectSettings, { path: project.path, opening });
  return (
    <ProjectSettingsForm
      key={settings.data ? 'loaded' : 'loading'}
      project={project}
      onRename={onRename}
      loaded={settings.data}
      unreadable={settings.status === 'error' ? problemOf(settings.error) : null}
    />
  );
}

function ProjectSettingsForm({
  project,
  onRename,
  loaded,
  unreadable,
}: BodyProps & { loaded: ProjectSettingsLoad | undefined; unreadable: Problem | null }) {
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
      <DialogFooter
        status={
          unreadable && (
            <p className="text-xs break-words text-state-fail">
              <ProblemText
                {...unreadable}
                message={`${unreadable.message} Fix it, then open Project settings again: saving now would write over it.`}
              />
            </p>
          )
        }
      >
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
