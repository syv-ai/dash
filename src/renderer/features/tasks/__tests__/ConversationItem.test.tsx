// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Task } from '@shared/types';
import { useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { ConversationItem } from '../ConversationItem';

const setShowConversation = vi.fn(async () => {});
const Item = ({ onSelect, children }: { onSelect?: (e: Event) => void; children?: unknown }) => (
  <button onClick={(e) => onSelect?.(e.nativeEvent)}>{children as string}</button>
);

beforeEach(() => {
  setShowConversation.mockClear();
  useProjects.setState({ setShowConversation });
});

it.each([
  { setting: false, own: null, says: 'Show as conversation', sets: true },
  { setting: false, own: true, says: 'Show as terminal', sets: null },
  { setting: true, own: null, says: 'Show as terminal', sets: false },
  { setting: true, own: false, says: 'Show as conversation', sets: null },
])(
  'with the setting $setting and its own $own it offers "$says"',
  ({ setting, own, says, sets }) => {
    useSettings.setState({ showConversation: setting });
    const task = { id: 't1', showConversation: own } as Task;
    const { unmount } = render(<ConversationItem task={task} Item={Item} />);
    fireEvent.click(screen.getByRole('button', { name: says }));
    expect(setShowConversation).toHaveBeenCalledWith(task, sets);
    unmount();
  },
);
