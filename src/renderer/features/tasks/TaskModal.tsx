import React, { useState, useCallback, useMemo, useReducer, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ArrowDown, FolderGit2, GitBranch, Loader2, Users } from 'lucide-react';
import { Combobox, Expandable, Segmented } from '@renderer/ui/components';
import {
  Badge,
  Button,
  Form,
  Input,
  useModalClose,
  Notice,
  SuggestionMenu,
  Textarea,
} from '@renderer/ui/primitives';
import {
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  Field,
  SettingRow,
  SwitchField,
} from '@renderer/ui/blocks';
import { accountName } from '@shared/accounts';
import { caught, caughtAs } from '@shared/caught';
import type { BranchInfo } from '@shared/git';
import type { CreateTaskOptions, LinkedItem, Task } from '@shared/types';
import type { GithubIssue } from '@shared/github';
import type { AzureDevOpsWorkItem } from '@shared/ado';
import { forgeCapabilitiesFor } from '@shared/forgeCapabilities';
import type { TaskModalDefaults } from '@renderer/state/ui';
import { branchSlug } from '@shared/slug';
import { linkedAdoWorkItem, linkedGithubIssue } from '@shared/taskContext';
import { PermissionModePicker } from './PermissionModePicker';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { ModelPicker } from './ModelPicker';
import { getTaskCreatability } from './taskModalCreatability';
import { isDirectCheckout, taskCheckout } from './checkout';
import { useControlInfo } from '@renderer/features/control';
import { initGitRepo, useTaskBranch } from '@renderer/features/git';
import { MainBranchNote } from './MainBranchNote';
import { queryAdoWorkItems, queryGithubIssues } from './actions';
import { BranchPrPicker } from './BranchPrPicker';
import { findBranchHolder, describeBranchHolder } from './branchHolder';
import { levelReading, useAccounts } from '@renderer/state/accounts';
import { useProjects } from '@renderer/state/projects';
import { useSlashCommands } from './useSlashCommands';
import { sharedFolderWarning } from './sharedFolder';
import { ExtraArgsField } from './ExtraArgsField';
import { validateExtraArgs } from '@shared/extraArgs';
import { addDirProblem, normalizeAddDirs } from '@shared/addDirs';
import { AddDirsField } from './AddDirsField';
import { EffortPicker } from './EffortPicker';
import { AgentPicker } from './AgentPicker';
import { AccountChoice } from './AccountChoice';
import { MainTaskPicker } from './MainTaskPicker';
import { selectMainTaskChoices } from './mainTaskChoices';
import { toast, useResource } from '@renderer/platform';
import { branchList, newTaskAccount, useBypassAvailability } from './resources';
import { readPick, shownDefault, withPrBranches } from './branchChoice';
import { usePrPick } from './prPick';
import { plural, errorText } from '@renderer/lib';
import {
  initialTaskForm,
  taskFormReducer,
  TASK_NAME_MAX,
  setField,
  type TaskForm,
  type TaskFormField,
} from './taskForm';

interface TaskModalProps {
  projectPath: string;
  projectId?: string;
  isGitRepo: boolean;
  gitRemote: string | null;
  /** The active tasks already working in the project's folder (not in a worktree). */
  inPlaceTasks?: readonly { id: string; name: string }[];
  /** Pre-resolved, so the issue picker and branch banner don't settle as the modal grows. */
  ghAvailable: boolean;
  adoConfigured: boolean;
  initialBranches?: BranchInfo[];
  /** The project's default branch (main's `projectDefaultBranch`), preselected. */
  defaultRef?: string;
  taskDefaults?: TaskModalDefaults | null;
  /** The main task it opens under, if any. */
  mainTaskId?: string | null;
  onClose: () => void;
  onCreate: (options: CreateTaskOptions) => Promise<boolean>;
}

/** The issue pickers show why a search failed; a fault among them is reported. */
const searchFailed = caughtAs('taskModal.search', undefined);

export function TaskModal({ onClose, ...body }: TaskModalProps) {
  return (
    // Visible overflow: the issue picker's list drops below the card.
    <Dialog size="xl" onClose={onClose} overflow="visible">
      <TaskModalBody {...body} />
    </Dialog>
  );
}

type TaskModalBodyProps = Omit<TaskModalProps, 'onClose'>;

/** An issue's or a work item's row in its picker: `#id title`, then its tags. */
function LinkedItemRow({ id, title, tags }: { id: number; title: string; tags: string[] }) {
  return (
    <>
      <div className="flex items-center gap-1.5">
        <span className="type-caption shrink-0 tabular-nums">#{id}</span>
        <span className="type-body truncate">{title}</span>
      </div>
      {tags.length > 0 && (
        <div className="mt-0.5 flex flex-wrap gap-1">
          {tags.map((tag) => (
            <Badge key={tag} size="sm">
              {tag}
            </Badge>
          ))}
        </div>
      )}
    </>
  );
}

const NO_TASKS: readonly { id: string; name: string }[] = [];
const NO_BRANCHES: BranchInfo[] = [];
const NO_MAIN_TASKS: Task[] = [];

function TaskModalBody({
  projectPath,
  projectId,
  isGitRepo,
  gitRemote,
  inPlaceTasks = NO_TASKS,
  ghAvailable,
  adoConfigured,
  initialBranches,
  defaultRef,
  taskDefaults,
  mainTaskId: openedUnder,
  onCreate,
}: TaskModalBodyProps) {
  const close = useModalClose();
  const [gitReady, setGitReady] = useState(isGitRepo);
  // A repository's folder takes one task on a branch (folderSharing): with one
  // there, the next gets a worktree.
  const folderHolder = gitReady ? inPlaceTasks[0] : undefined;
  const worktreeForced = !!folderHolder;
  const [form, dispatch] = useReducer(taskFormReducer, null, () =>
    initialTaskForm({
      defaults: taskDefaults,
      worktree: isGitRepo || worktreeForced,
      permissionMode: useSettings.getState().newTaskPermissionMode,
      model: useSettings.getState().newTaskModel,
      mainTaskId: openedUnder,
    }),
  );
  const {
    name,
    useWorktree,
    createNewBranch,
    pushRemote,
    updateFromRemote,
    chosenBranch,
    prBranches,
    permissionMode,
    model,
    effort,
    agent,
    contextPrompt,
    dashAccess,
    extraArgs,
    addDirs,
    issues,
    workItems,
  } = form;
  const setter = useCallback(
    <K extends TaskFormField>(field: K) =>
      (value: TaskForm[K]) =>
        dispatch(setField(field, value)),
    [],
  );
  const setContextPrompt = useMemo(() => setter('contextPrompt'), [setter]);
  const contextField = useRef<HTMLTextAreaElement>(null);
  const slash = useSlashCommands({
    field: contextField,
    projectPath,
    text: contextPrompt,
    setText: setContextPrompt,
  });
  const mainTasks = useProjects(
    useShallow((s) => (projectId ? selectMainTaskChoices(s, projectId) : NO_MAIN_TASKS)),
  );
  // One archived, or put under a task itself, while the dialog is open is no choice any more.
  const mainTask = mainTasks.find((t) => t.id === form.mainTaskId);
  const mainBranch = useTaskBranch(mainTask);
  // One whose session never ran has no conversation to copy.
  const canCopy = !!mainTask?.sessionId;
  const mainContext = useRuntime((s) => (mainTask ? s.contextUsage[mainTask.id] : undefined));
  const extraArgsOk = validateExtraArgs(extraArgs).ok;
  const addDirsOk = addDirs.every((d) => !addDirProblem(d));
  const accounts = useAccounts((s) => s.accounts);
  const hasAccountChoice = accounts.length > 1;
  // Another main task's reading replaces the last one's in place, so the cards
  // don't blink: until it is in, the last place's stands in, only to be shown.
  const inheritedRead = useResource(
    levelReading,
    hasAccountChoice ? newTaskAccount(projectId, mainTask?.id) : null,
    { keepPrevious: true },
  );
  const inheritedAccount = inheritedRead.data?.inherited;
  // One removed while the dialog is open is no choice any more; undefined with one account.
  const ownAccount = accounts.find((a) => a.id === form.account)?.id ?? null;
  const account = ownAccount ?? inheritedAccount?.value;
  const accountOnShow = hasAccountChoice ? accounts.find((a) => a.id === account) : undefined;
  // Claude Code finds a conversation only in the account it is in.
  const mainAccount = accounts.find((a) => a.id === mainTask?.sessionHome);
  const knownAccount = ownAccount ?? (inheritedRead.placeholder ? undefined : account);
  const copyElsewhere = !!knownAccount && !!mainAccount && mainAccount.id !== knownAccount;
  // The project's folder decides it for a task not made yet: a worktree reads
  // the same project files, and its local file sits at this root.
  const bypass = useBypassAvailability({ projectPath, account });
  const controlSupported = useControlInfo()?.supported ?? false;
  const [gitInitLoading, setGitInitLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  // Fetched on every open, the one place branches are fetched (a project switch
  // lists local refs only). Until it lands, the last open's fetched list (still
  // cached) or else the project's known branches (ahead/behind on the first,
  // the default) stand in: the dialog paints at its final layout, usable.
  const fetchedBranches = useResource(branchList, gitReady ? projectPath : null);
  const listedBranches = fetchedBranches.data ?? initialBranches ?? NO_BRANCHES;
  const branches = useMemo(
    () => withPrBranches(prBranches, listedBranches),
    [prBranches, listedBranches],
  );
  const branchLoading = fetchedBranches.status === 'loading' && listedBranches.length === 0;
  const branchError = fetchedBranches.status === 'error' ? errorText(fetchedBranches.error) : null;
  // An empty list can be trusted to mean "repo has no commits yet" once read.
  const branchFetchDone =
    (initialBranches?.length ?? 0) > 0 ||
    fetchedBranches.status === 'ready' ||
    fetchedBranches.status === 'error';
  // The default first shown, kept when the fetch puts a newer branch first.
  const [shownDefaultRef, setShownDefaultRef] = useState<string | null>(null);
  const pickedBranch = readPick(chosenBranch, listedBranches, prBranches);
  if (chosenBranch && !pickedBranch) dispatch({ type: 'pickBranch', branch: null });
  const selectedBranch = pickedBranch ?? shownDefault(listedBranches, shownDefaultRef, defaultRef);
  if (shownDefaultRef === null && !pickedBranch && selectedBranch) {
    setShownDefaultRef(selectedBranch.ref);
  }
  // Issue/work item selection: only what the remote's forge links tasks to.
  const linkedItems = forgeCapabilitiesFor(gitRemote)?.linkedItems;

  const showGithub = linkedItems === 'issues' && ghAvailable;
  const showAdo = linkedItems === 'workItems' && adoConfigured;

  // Only offered for a project (`showGithub`, `showAdo`), so one is named.
  const searchGithubIssues = useCallback(
    (query: string) => (projectId ? queryGithubIssues(projectId, query) : Promise.resolve([])),
    [projectId],
  );
  const searchAdoWorkItems = useCallback(
    (query: string) => (projectId ? queryAdoWorkItems(projectId, query) : Promise.resolve([])),
    [projectId],
  );

  async function handleGitInit() {
    setGitInitLoading(true);
    try {
      await initGitRepo(projectPath);
      setGitReady(true);
      dispatch({ type: 'gitInitialized' });
    } catch (err) {
      // The button stays; a second press tries again.
      caught('taskModal.gitInit', err);
      toast.error(errorText(err, 'git init failed'));
    } finally {
      setGitInitLoading(false);
    }
  }

  // A fresh repo (no commits) can't host a worktree and has no branch to
  // select: it becomes an in-place task, not a dead "Create Task" button.
  const { repoHasNoCommits, requiresBranchSelection } = getTaskCreatability({
    gitReady,
    branchFetchDone,
    branchError: !!branchError,
    branchCount: branches.length,
    hasSelectedBranch: !!selectedBranch,
  });

  // Tasks with no branch share the folder; say their edits can collide.
  const sharedWarning =
    !gitReady || repoHasNoCommits ? sharedFolderWarning(inPlaceTasks.map((t) => t.name)) : null;

  // On the main task's branch, that is the base: a new branch, and no branch to pick.
  const mainBase = useWorktree && form.fromMainBranch ? mainBranch : '';
  const directCheckout = !mainBase && isDirectCheckout({ createNewBranch, useWorktree });
  // No second worktree on a branch one already has, so block it up front.
  // In-place checkout is exempt: switching the primary repo to its own current
  // branch is legal.
  const branchInUse = useWorktree && !createNewBranch && !mainBase && !!selectedBranch?.checkedOut;
  // Name the holder; `tasksByProject` includes archived tasks.
  const projectTasks = useProjects((s) => (projectId ? s.tasksByProject[projectId] : undefined));
  const branchHolder = branchInUse
    ? describeBranchHolder(
        findBranchHolder(selectedBranch?.checkedOutPath, projectPath, projectTasks ?? []),
      )
    : '';

  // The PR head has been fetched to `branch`: in "Create new branch" it becomes
  // the base, else it's checked out directly. The create handler keys off
  // createNewBranch, so that toggle is left as-is.
  function handlePrPrepared(branch: string, title: string, checkedOut: boolean) {
    dispatch({
      type: 'prPrepared',
      branch: { name: branch, ref: branch, shortHash: '', relativeDate: '', checkedOut },
      title,
    });
  }

  // The PR the dialog opened on (`startPrPick`, as it opened): once its
  // head lands it is used as a pick from the list would be.
  const pick = usePrPick((s) => s.pick);
  const fromPr = pick && pick.projectId === projectId ? pick : null;
  const [fromPrUsed, setFromPrUsed] = useState(false);
  if (fromPr?.status === 'ready' && !fromPrUsed) {
    setFromPrUsed(true);
    handlePrPrepared(fromPr.prepared.branch, fromPr.pr.title, fromPr.prepared.checkedOut);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || isCreating) return;

    const ghItems: LinkedItem[] = issues.map(linkedGithubIssue);
    const adoItems: LinkedItem[] = workItems.map(linkedAdoWorkItem);
    const allLinkedItems: LinkedItem[] = [...ghItems, ...adoItems];
    const linkedItems = allLinkedItems.length > 0 ? allLinkedItems : undefined;

    const base = {
      name: name.trim(),
      permissionMode,
      model,
      effort,
      agent,
      linkedItems,
      contextPrompt: contextPrompt.trim() || undefined,
      // Hidden toggle (win32, or info not loaded yet) → no access, as shown.
      dashAccess: controlSupported ? dashAccess : false,
      // '' (not undefined) when cleared: the project default was prefilled.
      extraArgs: extraArgs.trim(),
      // [] (not undefined) when cleared, as above.
      addDirs: normalizeAddDirs(addDirs),
      parentTaskId: mainTask?.id ?? null,
      copyConversation: canCopy && !copyElsewhere && form.copyConversation,
      account: ownAccount ?? undefined,
    };

    // Only for a direct checkout of a branch behind its upstream, as the banner shows.
    const behind = selectedBranch?.upstream?.behind ?? 0;
    const wantRemote = updateFromRemote && behind > 0 && directCheckout;

    const checkout = taskCheckout({
      repoHasNoCommits,
      useWorktree,
      createNewBranch,
      gitReady,
      branch: selectedBranch,
      updateFromRemote: wantRemote,
      pushRemote,
      mainTaskBranch: mainBase,
    });
    if (!checkout) return;

    setIsCreating(true);
    try {
      const ok = await onCreate({ ...base, ...checkout });
      if (ok) close();
    } finally {
      setIsCreating(false);
    }
  }

  const behind = selectedBranch?.upstream?.behind ?? 0;
  const ahead = selectedBranch?.upstream?.ahead ?? 0;
  // A picked branch the task can start from: its notes on the remote show.
  const branchUsable = !!selectedBranch && !branchError && !branchInUse;
  // The remote's forge is one Dash can reach here: it offers PRs to start
  // from and items to link alike.
  const forgeConnected = showGithub || showAdo;
  const canSubmit =
    !!name.trim() &&
    !isCreating &&
    // No branch selected (e.g. the fetch failed) would silently create the task
    // on whatever branch the project is on.
    (!requiresBranchSelection || !!mainBase) &&
    !branchInUse &&
    extraArgsOk &&
    addDirsOk;

  return (
    <Form
      onSubmit={(e) => {
        void handleSubmit(e);
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <DialogHeader
        title="New task"
        description={projectPath.split(/[\\/]/).pop()}
        closeDisabled={isCreating}
      />
      <DialogBody>
        {hasAccountChoice && (
          <AccountChoice
            accounts={accounts}
            value={account}
            inherited={inheritedAccount}
            onPick={setter('account')}
          />
        )}
        <div className="grid grid-cols-2 items-start gap-x-6">
          {/* ── Left: where and how the task runs ── */}
          <div className="grid min-w-0 gap-5">
            <Field label="Name">
              <Input
                value={name}
                onChange={(e) => setter('name')(e.target.value)}
                placeholder="Fix auth bug, add dark mode…"
                maxLength={TASK_NAME_MAX}
                autoFocus
              />
            </Field>

            {sharedWarning && (
              <Notice tone="warn" icon={<Users size={14} strokeWidth={1.8} />}>
                {sharedWarning}
              </Notice>
            )}

            {gitReady && repoHasNoCommits ? (
              <Notice icon={<FolderGit2 size={14} strokeWidth={1.8} />}>
                No commits yet, so this task runs in the project folder. Make a first commit to use
                worktrees and branches.
              </Notice>
            ) : !gitReady ? (
              <SettingRow
                label="Not a git repository"
                hint="The task runs in the project folder."
                control={
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleGitInit()}
                    disabled={gitInitLoading}
                  >
                    {gitInitLoading ? 'Initializing…' : 'Initialize Git'}
                  </Button>
                }
              />
            ) : (
              <div className="grid gap-1">
                <SwitchField
                  label="Git worktree"
                  hint="An isolated checkout for this task."
                  helperText={
                    worktreeForced
                      ? `A task outside a worktree already exists: ${folderHolder.name}`
                      : undefined
                  }
                  checked={useWorktree}
                  onCheckedChange={(on) => {
                    if (!worktreeForced) setter('useWorktree')(on);
                  }}
                  locked={worktreeForced}
                />
                {useWorktree && mainBranch && (
                  <SwitchField
                    label="Start from the main task's branch"
                    hint={`A new branch from the last commit on ${mainBranch}, not from the project's base.`}
                    checked={form.fromMainBranch}
                    onCheckedChange={setter('fromMainBranch')}
                  />
                )}
                {useWorktree && !mainBase && (
                  <SwitchField
                    label="New branch"
                    hint={forgeConnected ? 'From a base branch or PR.' : 'From a base branch.'}
                    checked={createNewBranch}
                    // Keep the current selection across the toggle: it carries
                    // over as the base branch (and an in-use branch, blocked
                    // for checkout, becomes a valid base to start from).
                    onCheckedChange={setter('createNewBranch')}
                  />
                )}
                {useWorktree && (createNewBranch || mainBase) && (
                  <SwitchField
                    label="Push the branch"
                    hint={name.trim() ? `origin/${branchSlug(name.trim())}` : 'To origin.'}
                    checked={pushRemote}
                    onCheckedChange={setter('pushRemote')}
                  />
                )}
              </div>
            )}

            {mainBase && mainTask && <MainBranchNote task={mainTask} branch={mainBase} />}
            {gitReady && !repoHasNoCommits && !mainBase && (
              <Field
                group
                label={
                  useWorktree && createNewBranch
                    ? forgeConnected
                      ? 'Base branch or PR'
                      : 'Base branch'
                    : 'Branch'
                }
              >
                <BranchPrPicker
                  branches={branches}
                  selectedBranch={selectedBranch}
                  branchLoading={branchLoading}
                  branchError={branchError}
                  onSelectBranch={(branch) => dispatch({ type: 'pickBranch', branch })}
                  onRetry={() => {
                    void branchList.refresh(projectPath);
                  }}
                  showPrs={forgeConnected}
                  markInUse={!createNewBranch}
                  showUpstream={directCheckout}
                  projectPath={projectPath}
                  projectId={projectId}
                  onSelectPr={handlePrPrepared}
                  initialPick={fromPr}
                />

                {/* No second worktree goes on it: point at "New branch". */}
                {branchInUse && (
                  <Notice icon={<GitBranch size={14} strokeWidth={1.8} />}>
                    {selectedBranch?.name} is in use{branchHolder ? ` ${branchHolder}` : ''}. Turn
                    on New branch to start from it, or pick a free branch.
                  </Notice>
                )}

                {branchUsable && behind > 0 && directCheckout && (
                  <div className="grid gap-2">
                    <Notice icon={<ArrowDown size={14} strokeWidth={1.8} />}>
                      {plural(behind, 'commit')} behind the remote.{' '}
                      {updateFromRemote
                        ? `${selectedBranch.name} is fast-forwarded to origin first.`
                        : 'The local branch is used as it is.'}
                    </Notice>
                    <Segmented<'local' | 'pull'>
                      size="sm"
                      fullWidth={false}
                      aria-label="Behind the remote"
                      value={updateFromRemote ? 'pull' : 'local'}
                      onChange={(v) => setter('updateFromRemote')(v === 'pull')}
                      options={[
                        { value: 'local', label: 'Use local' },
                        { value: 'pull', label: 'Update from remote' },
                      ]}
                    />
                  </div>
                )}
                {/* New-branch case: the branch is cut from the freshly fetched
                    remote ref, so the local branch's ahead/behind isn't used. */}
                {branchUsable && !directCheckout && selectedBranch.upstream && (
                  <p className="type-caption">
                    Starts from the latest origin/{selectedBranch.name}.
                  </p>
                )}
                {branchUsable && directCheckout && behind === 0 && ahead > 0 && (
                  <p className="type-caption tabular-nums">
                    {plural(ahead, 'commit')} ahead of the remote.
                  </p>
                )}
              </Field>
            )}

            <div className="grid gap-1">
              {mainTasks.length > 0 && (
                <MainTaskPicker
                  topLevel
                  width="sm"
                  mainTasks={mainTasks}
                  value={mainTask?.id ?? null}
                  onChange={setter('mainTaskId')}
                />
              )}
              {canCopy && (
                <SwitchField
                  label="Copy its conversation"
                  hint={`The task starts knowing what ${mainTask.name} knows, its context as full${mainContext ? ` (${Math.round(mainContext.percentage)}% now)` : ''}. The two go on apart.`}
                  helperText={
                    copyElsewhere
                      ? `Only on ${accountName(mainAccount)}, the account that conversation is on.`
                      : undefined
                  }
                  disabled={copyElsewhere}
                  checked={form.copyConversation && !copyElsewhere}
                  onCheckedChange={setter('copyConversation')}
                />
              )}
              <PermissionModePicker
                width="sm"
                value={permissionMode}
                onChange={setter('permissionMode')}
                bypass={bypass}
              />
              <ModelPicker width="sm" value={model} onChange={setter('model')} />
              <EffortPicker width="sm" value={effort} onChange={setter('effort')} />
              <AgentPicker
                projectPath={projectPath}
                extraArgs={taskDefaults?.extraArgs}
                value={agent}
                onChange={setter('agent')}
              />
              {controlSupported && (
                <SwitchField
                  label="Dash access"
                  hint="The agent can use Dash: its ports and services, tasks of its own, and PR review drafts. Adds the dash and dash-review skills to the checkout (in .claude/skills, kept out of git), which explain dashctl."
                  checked={dashAccess}
                  onCheckedChange={setter('dashAccess')}
                />
              )}
            </div>
          </div>

          {/* ── Right: what the task starts with ── */}
          <div className="grid min-w-0 gap-5">
            <Expandable label="Context prompt" hint="optional" defaultOpen={!!contextPrompt.trim()}>
              {/* The prompt opens the task's first message, so a leading
                  /command runs: `/` there lists the project's skills and commands. */}
              <SuggestionMenu
                open={slash.open}
                label="Skills and commands"
                items={slash.items.map((c) => ({
                  value: c.name,
                  label: (
                    <>
                      /{c.name}
                      {c.description && <span className="text-ink-3"> {c.description}</span>}
                    </>
                  ),
                }))}
                active={slash.active}
                onActiveChange={slash.setActive}
                onPick={slash.pick}
                onClose={slash.close}
              >
                <Textarea
                  ref={contextField}
                  aria-label="Context prompt"
                  value={contextPrompt}
                  onChange={slash.onChange}
                  onSelect={slash.onSelect}
                  onKeyDown={slash.onKeyDown}
                  data-owns-escape={slash.open}
                  rows={8}
                  placeholder="Conventions, links, the ask. Start with / to run a skill or command."
                  className="resize-none"
                />
              </SuggestionMenu>
            </Expandable>

            {forgeConnected && (
              <Field group label={showAdo ? 'Work items' : 'Issues'} trailing="optional">
                {showGithub && (
                  <Combobox<GithubIssue>
                    search={searchGithubIssues}
                    onError={searchFailed}
                    value={issues}
                    onValueChange={setter('issues')}
                    getKey={(i) => i.number}
                    getLabel={(i) => `#${i.number}`}
                    renderItem={(issue) => (
                      <LinkedItemRow
                        id={issue.number}
                        title={issue.title}
                        tags={issue.labels.slice(0, 3)}
                      />
                    )}
                    placeholder="Search GitHub issues…"
                    label="GitHub issues"
                  />
                )}
                {showAdo && (
                  <Combobox<AzureDevOpsWorkItem>
                    search={searchAdoWorkItems}
                    onError={searchFailed}
                    value={workItems}
                    onValueChange={setter('workItems')}
                    getKey={(i) => i.id}
                    getLabel={(i) => `#${i.id}`}
                    renderItem={(item) => (
                      <LinkedItemRow
                        id={item.id}
                        title={item.title}
                        tags={[item.type, item.state, ...(item.tags?.slice(0, 2) ?? [])]}
                      />
                    )}
                    placeholder="Search work items…"
                    label="Azure DevOps work items"
                  />
                )}
              </Field>
            )}

            <Expandable
              label="Advanced"
              hint="optional"
              defaultOpen={!!extraArgs.trim() || addDirs.length > 0}
            >
              <AddDirsField value={addDirs} onChange={setter('addDirs')} />
              <ExtraArgsField value={extraArgs} onChange={setter('extraArgs')} />
            </Expandable>
          </div>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close} disabled={isCreating}>
          Cancel
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          {isCreating && <Loader2 size={14} strokeWidth={1.8} className="animate-spin" />}
          {isCreating
            ? 'Creating…'
            : accountOnShow
              ? `Create task on ${accountName(accountOnShow)}`
              : 'Create task'}
        </Button>
      </DialogFooter>
    </Form>
  );
}
