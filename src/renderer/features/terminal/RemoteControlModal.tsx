import React, { useState, useCallback } from 'react';
import { Check, Copy, Loader2, X } from 'lucide-react';
import { useResource, useWatch } from '@renderer/platform';
import { remoteControlDialog, remoteControlQr } from './remoteControl';
import type { RemoteControlState } from '@shared/types';
import { Button } from '@renderer/ui/primitives';
import { Dialog, DialogBody, DialogHeader } from '@renderer/ui/blocks';

interface RemoteControlModalProps {
  ptyId: string;
  state: RemoteControlState | null;
  onClose: () => void;
}

export function RemoteControlModal(props: RemoteControlModalProps) {
  return (
    <Dialog size="sm" onClose={props.onClose}>
      <RemoteControlBody ptyId={props.ptyId} state={props.state} />
    </Dialog>
  );
}

interface RemoteControlBodyProps {
  ptyId: string;
  state: RemoteControlState | null;
}

function RemoteControlBody({ ptyId, state }: RemoteControlBodyProps) {
  const [copied, setCopied] = useState(false);
  useWatch(remoteControlDialog, ptyId);
  // Opened with no state: the dialog asked for remote control, and says so
  // until the link arrives.
  const [askedOnOpen] = useState(state === null);
  const enabling = askedOnOpen && !state?.url;
  const qrDataUrl = useResource(remoteControlQr, state?.url ?? null).data ?? null;

  const handleCopy = useCallback(() => {
    if (!state?.url) return;
    void navigator.clipboard.writeText(state.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [state?.url]);

  return (
    <>
      <DialogHeader
        title="Remote control"
        hint="Continue this session from your phone or another browser: scan the code, or open the link."
      />
      <DialogBody className="justify-items-center text-center">
        {enabling && !state?.url ? (
          <>
            <QrSlot>
              <Loader2 size={14} strokeWidth={1.8} className="animate-spin text-icon" />
            </QrSlot>
            <p className="type-body">Turning on remote access…</p>
          </>
        ) : state?.url ? (
          <>
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="Remote control QR code" className="size-50 rounded-lg" />
            ) : (
              <QrSlot />
            )}
            <Button variant="secondary" className="w-full" onClick={handleCopy}>
              {copied ? (
                <Check size={14} strokeWidth={1.8} />
              ) : (
                <Copy size={14} strokeWidth={1.8} />
              )}
              {copied ? 'Copied' : 'Copy link'}
            </Button>
          </>
        ) : (
          <>
            <QrSlot>
              <X size={14} strokeWidth={1.8} className="text-icon" />
            </QrSlot>
            <p className="type-body">
              Couldn&rsquo;t turn on remote access. It needs a Claude Pro plan and a signed-in
              Claude Code.
            </p>
          </>
        )}
      </DialogBody>
    </>
  );
}

/** Where the QR code goes, while there is none. */
function QrSlot({ children }: { children?: React.ReactNode }) {
  return (
    <div className="flex size-50 items-center justify-center rounded-lg bg-well">{children}</div>
  );
}
