import { useId } from 'react';
import {
  AUTO_SLEEP_CHOICES,
  AUTO_SLEEP_LABELS,
  COMMAND_PRIORITY_LABELS,
  KEPT_READY_MAX,
  KEPT_READY_MIN,
  useSettings,
} from '@renderer/state/settings';
import { COMMAND_PRIORITIES } from '@shared/commandPriority';
import {
  MEMORY_WARNING_MAX_GB,
  MEMORY_WARNING_MIN_GB,
  clampMemoryWarningGb,
} from '@shared/systemHealth';
import { os } from '@renderer/lib';
import { Input, Select, Slider } from '@renderer/ui/primitives';
import { FormSection, SettingRow, SwitchField } from '@renderer/ui/blocks';
import { useDraft } from '@renderer/ui/hooks';

/** The ref of the section a link lands on (page "performance#sessions"): one
 *  function, so it runs once, as the section mounts. */
const scrollToStart = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'start' });

/** What Dash and its sessions cost the machine, and what keeps it down:
 *  Memory (the health icon, the warning, their threshold; SystemHealthService),
 *  Sessions (auto-sleep, whether they outlive Dash, and on macOS their commands' priority)
 *  and Terminals (how many stay ready). */
export function PerformanceTab({ landing }: { landing: string | undefined }) {
  const landOn = (name: string) => (name === landing ? scrollToStart : undefined);
  const healthIcon = useSettings((s) => s.systemHealthIcon);
  const setHealthIcon = useSettings((s) => s.setSystemHealthIcon);
  const warning = useSettings((s) => s.memoryWarning);
  const setWarning = useSettings((s) => s.setMemoryWarning);
  const gb = useSettings((s) => s.memoryWarningGb);
  const setGb = useSettings((s) => s.setMemoryWarningGb);
  const autoSleep = useSettings((s) => s.autoSleepAfter);
  const setAutoSleep = useSettings((s) => s.setAutoSleepAfter);
  const stopOnQuit = useSettings((s) => s.stopSessionsOnQuit);
  const setStopOnQuit = useSettings((s) => s.setStopSessionsOnQuit);
  const priority = useSettings((s) => s.commandPriority);
  const setPriority = useSettings((s) => s.setCommandPriority);
  const keptReady = useSettings((s) => s.terminalsKeptReady);
  const setKeptReady = useSettings((s) => s.setTerminalsKeptReady);
  // A draft while typing, so "0.5" isn't clamped at its "0"; kept on blur or Enter.
  const [draft, setDraft] = useDraft(gb, String);
  const commit = () => {
    const next = clampMemoryWarningGb(parseFloat(draft), os === 'darwin');
    setDraft(String(next));
    if (next !== gb) setGb(next);
  };
  // The number follows the drag; the setting is saved (and applied) only on
  // release, so dragging 8→2→8 doesn't close six terminals on the way.
  const [keptReadyDraft, setKeptReadyDraft] = useDraft(keptReady);
  const id = useId();

  const thresholdOff = !healthIcon && !warning;

  return (
    <>
      <FormSection title="Memory" ref={landOn('memory')}>
        <SwitchField
          label="Health icon"
          hint={{
            title: 'Beside Settings',
            body: 'Turns amber when Dash and its sessions pass the threshold or macOS reports memory pressure, and breathes when the pressure is critical. Click it to see what uses the memory and to put idle tasks to sleep.',
          }}
          checked={healthIcon}
          onCheckedChange={setHealthIcon}
        />
        <SwitchField
          label="Memory warning"
          hint={{
            title: 'Dash and its sessions',
            body: 'Counts Dash and every task session with its subagents, MCP servers and shells. Warns once when they pass the threshold, or when macOS reports memory pressure, and offers to put idle tasks to sleep. A desktop notification while Dash is in the background.',
          }}
          checked={warning}
          onCheckedChange={setWarning}
        />
        <SettingRow
          label="Threshold"
          hint="Dash and its sessions together. The icon and the warning both use it."
          htmlFor={id}
          disabled={thresholdOff}
          control={
            <span className="flex items-center gap-1.5">
              <Input
                id={id}
                type="number"
                min={MEMORY_WARNING_MIN_GB}
                max={MEMORY_WARNING_MAX_GB}
                step={0.5}
                value={draft}
                disabled={thresholdOff}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commit();
                }}
                className="w-16 text-right"
              />
              <span className="type-caption">GB</span>
            </span>
          }
        />
      </FormSection>

      <FormSection title="Sessions" ref={landOn('sessions')}>
        <SettingRow
          label="Sleep idle sessions"
          hint={{
            title: "Frees a session's memory",
            body: "Puts a task's session to sleep once it has sat at rest this long since you last saw it. A live session holds about 400 MB; a sleeping one holds nothing and wakes with its context when you open the task. Never a session that is working, waiting on you or finished unseen, the task on screen, a protected task, or one under remote control.",
          }}
          control={
            <Select
              aria-label="Sleep idle sessions"
              className="w-56"
              value={autoSleep}
              onValueChange={setAutoSleep}
              options={AUTO_SLEEP_CHOICES.map((v) => ({ value: v, label: AUTO_SLEEP_LABELS[v] }))}
            />
          }
        />
        <SwitchField
          label="Stop sessions on quit"
          hint={
            stopOnQuit
              ? 'Quitting Dash stops every task session. Opening a task resumes it from its transcript.'
              : 'Sessions keep running after Dash quits and are picked up on the next launch. Claude Code parks idle ones after about an hour.'
          }
          checked={stopOnQuit}
          onCheckedChange={setStopOnQuit}
        />
        {os === 'darwin' && (
          <SettingRow
            label="Command priority"
            hint={{
              title: "What a task's Bash commands run at",
              body: 'At Low, the tests, builds and dev servers a task starts give way to your own apps when the processor is busy, and run at nearly full speed when it is free. Local MCP servers and hooks stay at normal priority. A change applies from the next command. What is already running keeps its priority.',
            }}
            control={
              <Select
                aria-label="Command priority"
                className="w-56"
                value={priority}
                onValueChange={setPriority}
                options={COMMAND_PRIORITIES.map((v) => ({
                  value: v,
                  label: COMMAND_PRIORITY_LABELS[v],
                }))}
              />
            }
          />
        )}
      </FormSection>

      <FormSection title="Terminals" ref={landOn('terminals')}>
        <SettingRow
          label="Kept ready"
          hint="Recently viewed task terminals that show instantly. An older task reconnects when you open it, taking a moment to redraw. Fewer use less memory."
          control={
            <span className="flex w-56 items-center gap-3">
              <Slider
                value={keptReadyDraft}
                onValueChange={setKeptReadyDraft}
                onValueCommit={setKeptReady}
                min={KEPT_READY_MIN}
                max={KEPT_READY_MAX}
                aria-label="Terminals kept ready"
              />
              <span className="type-body w-5 text-right tabular-nums">{keptReadyDraft}</span>
            </span>
          }
        />
      </FormSection>
    </>
  );
}
