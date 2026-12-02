import { ClaudeUpdateDialog } from './ClaudeUpdateDialog';
import { useClaudeUpdate } from './claudeUpdateStore';

/** The Claude Code update flow's restart dialog; its toast is `claudeUpdateModule`'s. */
export function ClaudeUpdateHost() {
  const state = useClaudeUpdate((s) => s.state);
  const open = useClaudeUpdate((s) => s.dialogOpen);
  if (!open || !state) return null;
  return (
    <ClaudeUpdateDialog
      state={state}
      onClose={() => useClaudeUpdate.setState({ dialogOpen: false })}
    />
  );
}
