/**
 * Remote control for a task's Claude session: turning it on while its dialog
 * is open, and the QR code for the link Claude Code hands back.
 */
import QRCode from 'qrcode';
import { createResource, createWatch, request, toast, type Resource } from '@renderer/platform';
import { useRuntime } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';

/** Each link's QR code (a data URL), keyed by the link, so a code never shows
 *  under another link (#233). */
export const remoteControlQr: Resource<string, string> = createResource<string, string>({
  name: 'remoteControlQr',
  key: (url) => url,
  fetch: (url) =>
    QRCode.toDataURL(url, { width: 200, margin: 2, color: { dark: '#000000', light: '#ffffff' } }),
  keep: 4,
});

/**
 * Held while a session's remote control dialog is open. Opening it on a
 * session with no link turns it on (sends `/rc`), once per
 * open however often the dialog mounts (#231). Refused, it closes and says why.
 */
export const remoteControlDialog = createWatch<string>({
  key: (ptyId) => ptyId,
  start(ptyId) {
    if (!useRuntime.getState().remoteControlStates[ptyId]?.url) {
      request('pty:enableRemoteControl', ptyId).catch((err: unknown) => {
        const ui = useUi.getState();
        if (ui.remoteControlModalPtyId === ptyId) ui.setRemoteControlModalPtyId(null);
        toast.failure("Remote control wasn't turned on", err);
      });
    }
  },
});
