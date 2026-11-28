import React, { useEffect, useState } from 'react';
import { Bot } from 'lucide-react';
import type { AgentDefinition } from '../../../shared/slashCommands';
import { SettingRow } from '@renderer/ui';
import { Select, type SelectOption } from '@renderer/ui';

const NONE = '';

const HINT =
  "Run the session as one of your custom agents (claude --agent): its prompt replaces Claude Code's default one, and its tools and model apply. From .claude/agents in the project or your home, an enabled plugin, or a plugin the project's extra arguments load with --plugin-dir. Fixed once the task is made.";

/** The custom agents a session in `projectPath` can run as, the plugins of
 *  `extraArgs`' `--plugin-dir` folders included; [] until read or on error. */
export function useAgents(projectPath: string, extraArgs?: string): AgentDefinition[] {
  const [agents, setAgents] = useState<AgentDefinition[]>([]);
  useEffect(() => {
    let live = true;
    void window.electronAPI.agentsList({ projectPath, extraArgs }).then((resp) => {
      if (live) setAgents(resp.success && resp.data ? resp.data : []);
    });
    return () => {
      live = false;
    };
  }, [projectPath, extraArgs]);
  return agents;
}

/**
 * New task's Agent: one settings row, None or a custom agent by name, the
 * chosen one's description under it. `null` is None (no `--agent`).
 */
export function AgentPicker({
  projectPath,
  extraArgs,
  value,
  onChange,
}: {
  projectPath: string;
  /** The project's default extra arguments: their `--plugin-dir` plugins' agents are listed too. */
  extraArgs?: string;
  value: string | null;
  onChange: (agent: string | null) => void;
}) {
  const agents = useAgents(projectPath, extraArgs);
  const options: SelectOption<string>[] = [
    { value: NONE, label: 'None' },
    ...agents.map((a) => ({ value: a.name, label: a.name })),
  ];
  const chosen = agents.find((a) => a.name === value);
  return (
    <SettingRow
      label="Agent"
      hint={agents.length > 0 ? HINT : `${HINT} This project has none yet.`}
      note={chosen?.description || undefined}
      control={
        <div className="w-48">
          <Select<string>
            aria-label="Agent"
            value={value ?? NONE}
            onValueChange={(v) => onChange(v === NONE ? null : v)}
            options={options}
            renderOption={(opt) => (
              <span className="inline-flex min-w-0 items-center gap-2 align-middle">
                <Bot size={14} strokeWidth={1.8} className="shrink-0 text-icon" />
                <span className="truncate">{opt.label}</span>
              </span>
            )}
          />
        </div>
      }
    />
  );
}
