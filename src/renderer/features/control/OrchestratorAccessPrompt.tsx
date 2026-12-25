import { ConfirmModal } from '@renderer/ui/blocks';
import { answerAccessRequest, endAccessRequest, useAccessRequest } from './store';

/** Asks, when `dashctl` from outside Dash finds orchestrator access off,
 *  whether to turn it on. Allow sets the same Settings switch; Deny (or
 *  closing) leaves it off. Main closes a prompt nobody answered in time. */
export function OrchestratorAccessPrompt() {
  const requestId = useAccessRequest((s) => s.requestId);
  if (requestId === null) return null;

  return (
    <ConfirmModal
      key={requestId}
      title="Let an outside agent control Dash?"
      message="It could create and drive tasks, read what they show, and run their services. Turn it off again in Settings → Orchestrator."
      confirmLabel="Allow"
      cancelLabel="Deny"
      onConfirm={() => answerAccessRequest(requestId, true)}
      onCancel={() => answerAccessRequest(requestId, false)}
      onClose={() => endAccessRequest(requestId)}
    />
  );
}
