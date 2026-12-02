import { useState } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import type { ClaudeCliInfo } from '@shared/types';
import { cn } from '@renderer/lib';
import { recheckClaudeCli } from '@renderer/state/runtime';
import { Button } from '@renderer/ui/primitives';
import { PaneCard } from '@renderer/ui/components';

/**
 * Replaces the task terminal when the Claude Code CLI is missing or older
 * than the floor Dash requires. Nothing is spawned behind it: MainContent
 * renders this instead of TerminalPane, and pty:startDirect refuses anyway.
 * Git panels, ports and shell drawers keep working around it.
 */
export function ClaudeCliGate({ info }: { info: ClaudeCliInfo }) {
  const [checking, setChecking] = useState(false);
  const command = info.installed ? 'claude update' : 'npm install -g @anthropic-ai/claude-code';

  async function recheck() {
    setChecking(true);
    try {
      await recheckClaudeCli();
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="flex h-full motion-safe:animate-fade-in items-center justify-center px-6">
      <PaneCard
        icon={<TriangleAlert size={16} strokeWidth={1.8} />}
        tone="warn"
        title={info.installed ? 'Claude Code needs an update' : 'Claude Code CLI not found'}
        body={
          info.installed
            ? `Dash runs task sessions on Claude Code ${info.minVersion} or newer. This machine has ${info.version ?? 'an unknown version'}.`
            : `Dash runs task sessions through the Claude Code CLI (${info.minVersion} or newer).`
        }
      >
        <div className="grid w-full gap-2">
          <pre className="overflow-x-auto rounded-lg bg-hover px-3 py-2 font-mono text-xs text-ink-2">
            {command}
          </pre>
          {info.path && <p className="type-caption truncate">{info.path}</p>}
        </div>
        <Button variant="secondary" size="sm" onClick={() => void recheck()} disabled={checking}>
          <RefreshCw
            size={14}
            strokeWidth={1.8}
            className={cn(checking && 'motion-safe:animate-spin')}
          />
          Check again
        </Button>
      </PaneCard>
    </div>
  );
}
