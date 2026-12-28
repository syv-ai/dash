import { MessagesSquare, SquareTerminal } from 'lucide-react';
import { choiceToShow, showsConversation } from '@shared/showsConversation';
import type { Task } from '@shared/types';
import { useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import type { MenuParts } from './menuParts';

/** A task menu's switch between Claude Code's terminal and Dash's conversation, for this task alone; back on what the setting says, it goes by that again. */
export function ConversationItem({ task, Item }: { task: Task; Item: MenuParts['Item'] }) {
  const byDefault = useSettings((s) => s.showConversation);
  const setShown = useProjects((s) => s.setShowConversation);
  const isShown = showsConversation(task, byDefault);
  const Icon = isShown ? SquareTerminal : MessagesSquare;
  return (
    <Item onSelect={() => void setShown(task, choiceToShow(!isShown, byDefault))}>
      <Icon size={13} strokeWidth={1.8} />
      {isShown ? 'Show as terminal' : 'Show as conversation'}
    </Item>
  );
}
