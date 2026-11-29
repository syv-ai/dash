import { useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
import { ClaudeUpdateDialog } from './ClaudeUpdateDialog';

/** The Claude Code update flow's restart dialog; its toast is `claudeUpdateModule`'s. */
export function ClaudeUpdateHost() {
  const state = useRuntime((s) => s.claudeUpdate);
  const open = useUi((s) => s.claudeUpdateOpen);
  const setOpen = useUi((s) => s.setClaudeUpdateOpen);
  if (!open || !state) return null;
  return <ClaudeUpdateDialog state={state} onClose={() => setOpen(false)} />;
}
