import React from 'react';
import { Bot } from 'lucide-react';
import type { AgentDefinition } from '@shared/slashCommands';
import { useResource } from '@renderer/platform';
import { OptionPicker } from '@renderer/ui/blocks';
import type { SelectOption } from '@renderer/ui/primitives';
import { customAgents } from './resources';

const NONE = '';
const NO_AGENTS: AgentDefinition[] = [];

const HINT =
  "Run the session as one of your custom agents (claude --agent): its prompt replaces Claude Code's default one, and its tools and model apply. From .claude/agents in the project or your home, an enabled plugin, or a plugin the project's extra arguments load with --plugin-dir. Fixed once the task is made.";

/** The custom agents a session in `projectPath` can run as, the plugins of
 *  `extraArgs`' `--plugin-dir` folders included; [] until read or on error. */
export function useAgents(projectPath: string, extraArgs?: string): AgentDefinition[] {
  return useResource(customAgents, { projectPath, extraArgs }).data ?? NO_AGENTS;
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
  const hint = agents.length > 0 ? HINT : `${HINT} This project has none yet.`;
  return (
    <OptionPicker<string>
      label="Agent"
      icon={Bot}
      width="sm"
      value={value ?? NONE}
      options={options}
      hintFor={() => hint}
      note={agents.find((a) => a.name === value)?.description || undefined}
      onChange={(v) => onChange(v === NONE ? null : v)}
    />
  );
}
