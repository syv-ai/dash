import { useState } from 'react';
import { Bot, ChevronUp } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@renderer/ui/primitives';
import { NOTES_SEND } from '@renderer/features/comments';
import { useCommandHandlers } from '@renderer/state/keyboard';
import { NotesTray } from './NotesTray';

interface Props {
  taskId: string;
  /** The task's notes still to send, across every view. */
  unsent: number;
  /** Jump to a note — switches to its view (scope) + file as needed. */
  onNavigate: (scope: string, filePath: string, commentId: string) => void;
}

/** Below the code outside a PR view: "n to send", opening the task's Notes
 *  tray (the Review view shows the same tray). Send notes (the palette's)
 *  opens it with Send all focused. */
export function CommentsMenu({ taskId, unsent, onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  const [bySend, setBySend] = useState(false);
  const keys = useCommandHandlers({
    [NOTES_SEND]: () => {
      setBySend(true);
      setOpen(true);
    },
  });
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setBySend(false);
      }}
    >
      <PopoverTrigger asChild>
        <Button ref={keys} size="sm" variant="secondary" className="group/trigger">
          <Bot size={14} strokeWidth={1.8} />
          <span className="tabular-nums">{unsent} to send</span>
          <ChevronUp
            size={14}
            strokeWidth={1.8}
            className="transition-transform duration-calm ease-settle group-aria-expanded/trigger:rotate-180"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" sideOffset={8} className="w-115">
        <div className="scrollbar-thin-hover max-h-130 overflow-y-auto py-2">
          <NotesTray
            taskId={taskId}
            focusSend={bySend}
            onNavigate={(scope, path, id) => {
              setOpen(false);
              onNavigate(scope, path, id);
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
