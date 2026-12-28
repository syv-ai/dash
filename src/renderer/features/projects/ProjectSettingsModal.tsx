import React, { useState } from 'react';
import { AdoConnectionForm } from './vcs/ado/AdoConnectionForm';
import { isAdoRemote } from '@shared/urls';
import type { Project } from '@shared/types';
import type { LocalWorkspaceConfig } from '@shared/workspaceConfig';
import { Button, useModalClose, ErrorText } from '@renderer/ui/primitives';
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
import { problemOf, request, toast, useResource, type Problem } from '@renderer/platform';
import { setAccount, trackHiddenTabs } from '@renderer/features/tasks';
import { AccountField, useAccountLevel } from '@renderer/features/tasks/views';
import { knownBranches } from '@renderer/state/projects';
import {
  nextOpening,
  projectSettings,
  projectSidebarTabs,
  type ProjectSettingsLoad,
} from './resources';

interface ProjectSettingsModalProps {
  project: Project;
  onClose: () => void;
  /** Resolves false when the rename failed (which has been said): the save stops there. */
  onRename: (id: string, name: string) => Promise<boolean>;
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
    loaded ? configToValues(loaded.shared, project.name) : null,
  );
  const [loadedLocal] = useState<LocalValues | null>(() =>
    loaded ? localToValues(loaded.local) : null,
  );
  const [local, setLocal] = useState(loadedLocal);
  const ignored = loaded?.shared?.ignoredLocalOnlyKeys ?? [];
  // The detected default includes a configured base ref, which a cleared field drops.
  const known = useResource(knownBranches, project.isGitRepo ? project.path : null).data;
  const detected = loaded?.shared?.taskDefaults?.baseRef ? undefined : known?.defaultBranch?.ref;
  const [saving, setSaving] = useState(false);
  const accountLevel = useAccountLevel({ scope: 'project', id: project.id });
  /** The account as picked here; undefined until then. */
  const [account, setProjectAccount] = useState<string | null>();

  async function save(next: ConfigureValues, own: LocalWorkspaceConfig) {
    setSaving(true);
    try {
      const name = next.name.trim();
      if (name && name !== project.name && !(await onRename(project.id, name))) return;
      try {
        await request('workspaceConfig:write', {
          projectPath: project.path,
          config: valuesToConfig(next),
        });
      } catch (error) {
        toast.failure('Couldn’t save the project settings', error);
        return;
      }
      // Its base ref is the project's default branch, which New task preselects.
      if (project.isGitRepo) void knownBranches.refresh(project.path);
      try {
        if (Object.keys(own).length > 0) {
          await request('workspaceConfig:writeLocal', { projectPath: project.path, config: own });
        }
      } catch (error) {
        toast.failure('Couldn’t save your own project settings', error);
        return;
      }
      if (own.sidebarTabs) {
        projectSidebarTabs.set(project.path, own.sidebarTabs);
        trackHiddenTabs('project', loadedLocal?.sidebarTabs ?? {}, own.sidebarTabs);
      }
      const scope = { scope: 'project', id: project.id } as const;
      if (account !== undefined && !(await setAccount(scope, account))) return;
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
        {value && <ConfigureForm value={value} onChange={setValue} baseRefPlaceholder={detected} />}
        {local && (
          <LocalDefaultsForm value={local} onChange={setLocal} ignored={ignored}>
            <AccountField
              level={accountLevel}
              own={account}
              hint="The Claude account this project's tasks start on, those with an account of their own aside. A task with a conversation moves only when you move it, from its menu or Details. Kept in Dash, not in the project's folder."
              onPick={setProjectAccount}
            />
          </LocalDefaultsForm>
        )}
        {isAdoRemote(project.gitRemote) && (
          <FormSection title="Azure DevOps">
            <AdoConnectionForm projectId={project.id} />
          </FormSection>
        )}
      </DialogBody>
      <DialogFooter
        status={
          unreadable && (
            <div className="type-caption">
              <ErrorText>
                <ProblemText
                  {...unreadable}
                  message={`${unreadable.message} Fix it, then open Project settings again.`}
                />
              </ErrorText>
            </div>
          )
        }
      >
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={!value || !local || !localValuesOk(local) || saving}
          onClick={() =>
            value && local && loadedLocal && void save(value, valuesToLocal(local, loadedLocal))
          }
        >
          Save
        </Button>
      </DialogFooter>
    </>
  );
}
