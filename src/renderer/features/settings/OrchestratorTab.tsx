import { shellQuote } from '@shared/shellQuote';
import { useControlInfo } from '@renderer/features/control';
import { OrchestratorSettings } from '@renderer/features/tasks/views';
import { useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { Code } from '@renderer/ui/primitives';
import { CopyButton, FormSection, SwitchField } from '@renderer/ui/blocks';

/** Who may steer every task: Dash's own orchestrator, and agents outside Dash. */
export function OrchestratorTab() {
  return (
    <>
      <OwnOrchestratorSection />
      <OutsideAgentsSection />
    </>
  );
}

/**
 * Dash's orchestrator: on or off, and while there is one, how its session
 * runs. It works through the control API, so where that doesn't run there is
 * none, and the section says so.
 */
function OwnOrchestratorSection() {
  const info = useControlInfo();
  const enabled = useSettings((s) => s.orchestratorEnabled);
  const setEnabled = useSettings((s) => s.setOrchestratorEnabled);
  const task = useProjects((s) => s.orchestrator?.task);
  if (!info) return null;

  return (
    <FormSection title="Dash’s orchestrator">
      {info.supported ? (
        <>
          <SwitchField
            label="Orchestrator"
            hint="A session of Dash's own at the foot of the sidebar that sees every project and task, and starts or steers tasks when you ask it to."
            checked={enabled}
            onCheckedChange={setEnabled}
          />
          {task && <OrchestratorSettings task={task} />}
        </>
      ) : (
        <p className="type-body">
          There is no orchestrator on Windows: it works through Dash&rsquo;s control API, which
          doesn&rsquo;t run there.
        </p>
      )}
    </FormSection>
  );
}

/** Whether agents outside Dash may control it and, when on, where `dashctl` is, for one to run.
 *  Hidden where the control API doesn't run (win32). */
function OutsideAgentsSection() {
  const enabled = useSettings((s) => s.orchestratorAccess);
  const setEnabled = useSettings((s) => s.setOrchestratorAccess);
  const info = useControlInfo();
  if (!info?.supported) return null;
  const command = shellQuote(info.dashctlPath);

  return (
    <FormSection title="Agents outside Dash">
      <SwitchField
        label="Let other agents control Dash"
        hint={
          <>
            A Claude Code session outside Dash can create and drive tasks with <Code>dashctl</Code>.
            Holi&rsquo;s Dash plugin finds it by itself; elsewhere, run it by this path.
          </>
        }
        checked={enabled}
        onCheckedChange={setEnabled}
      >
        {enabled && (
          <div className="flex h-7.5 items-center gap-1 rounded-md bg-well pr-0.5 pl-2.5">
            <code className="type-caption min-w-0 flex-1 truncate font-mono select-all">
              {command}
            </code>
            <CopyButton text={command} title="Copy path" />
          </div>
        )}
      </SwitchField>
    </FormSection>
  );
}
