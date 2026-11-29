import React, { useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { ClaudeCliInfo } from '@shared/types';
import { recheckClaudeCli } from '@renderer/state/runtime';
import { Button, Card } from '@renderer/ui/primitives';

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
    <div className="flex h-full animate-fade-in items-center justify-center px-6">
      <Card className="w-full max-w-110">
        <div className="flex items-start gap-3.5">
          <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 bg-warn/12 ring-1 ring-warn/25">
            <AlertTriangle size={15} className="text-warn" strokeWidth={1.8} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="type-heading">
              {info.installed ? 'Claude Code needs an update' : 'Claude Code CLI not found'}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-ink-2">
              {info.installed
                ? `Dash runs task sessions on Claude Code ${info.minVersion} or newer. This machine has ${info.version ?? 'an unknown version'}.`
                : `Dash runs task sessions through the Claude Code CLI (${info.minVersion} or newer).`}
            </p>
            <pre className="mt-3 px-3 py-2 overflow-x-auto rounded-lg bg-hover font-mono text-xs text-ink-2">
              {command}
            </pre>
            {info.path && <p className="type-caption mt-2 truncate">{info.path}</p>}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void recheck()}
              disabled={checking}
              className="mt-3"
            >
              <RefreshCw size={14} strokeWidth={1.8} className={checking ? 'animate-spin' : ''} />
              Check again
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
