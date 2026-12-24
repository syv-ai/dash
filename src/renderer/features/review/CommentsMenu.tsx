import { useRef, useState } from 'react';
import { Bot, ChevronUp } from 'lucide-react';
import {
  Button,
  Popover,
  PopoverContent,
  PopoverScroll,
  PopoverTrigger,
} from '@renderer/ui/primitives';
import { NOTES_SEND } from '@renderer/features/comments';
import { useCommandHandlers } from '@renderer/state/keyboard';
import { NotesTray } from './NotesTray';
import { useReviewModes } from './reviewMode';
import { askSendAll } from './sendAllAsk';

interface Props {
  taskId: string;
  /** The task's notes still to send, across every view. */
  unsent: number;
  /** Jump to a note — switches to its view (scope) + file as needed. */
  onNavigate: (scope: string, path: string, commentId: string) => void;
}

/** Below the code outside a PR view: "n to send", opening the task's Notes
 *  tray (the Review view shows the same tray). Send notes (the palette's)
 *  opens it with Send all focused, outside review mode, whose Threads tab
 *  holds the tray then. */
export function CommentsMenu({ taskId, unsent, onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  const reviewing = useReviewModes((s) => !!s.modes[taskId]);
  // What had focus as Send notes opened the tray, which it goes back to: not
  // the trigger, which the key never touched.
  const from = useRef<Element | null>(null);
  const keys = useCommandHandlers({
    [NOTES_SEND]: reviewing
      ? undefined
      : () => {
          from.current = document.activeElement;
          askSendAll();
          setOpen(true);
        },
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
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
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        className="w-115"
        onCloseAutoFocus={(e) => {
          const back = from.current;
          from.current = null;
          if (!(back instanceof HTMLElement) || !back.isConnected) return;
          e.preventDefault();
          back.focus({ preventScroll: true });
        }}
      >
        <PopoverScroll>
          <div className="py-2">
            <NotesTray
              taskId={taskId}
              onNavigate={(scope, path, id) => {
                setOpen(false);
                onNavigate(scope, path, id);
              }}
            />
          </div>
        </PopoverScroll>
      </PopoverContent>
    </Popover>
  );
}
