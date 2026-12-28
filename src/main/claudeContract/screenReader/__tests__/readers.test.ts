import { expect, it } from 'vitest';
import type { PanelItem } from '@shared/conversation/panel';
import { hintOf } from '../readers/hintActions';
import { leaveIn } from '../readers/leave';
import { copiedIn } from '../readers/values';

// What the recorded screens don't show; the rest is in their frames.

const text = (words: string): PanelItem => ({ kind: 'text', text: words });
const quote = (words: string): PanelItem => ({ kind: 'quote', text: words });
const leave = (title: string, ...items: PanelItem[]) =>
  leaveIn({ title: `Permission Required: ${title}`, items });

it('keeps all the words of a prompt of an unknown kind', () => {
  const items = [text('gadget(3)'), text('Do you want to proceed?')];
  expect(leave('Use a gadget', ...items)).toMatchObject({
    to: 'other',
    question: 'Use a gadget',
    about: null,
    items,
  });
  expect(leave('Gadget', text('gadget(3)'), text('Lend it a gadget?'))).toMatchObject({
    to: 'other',
    question: 'Lend it a gadget?',
    about: 'Gadget',
    items: [text('gadget(3)')],
  });
});

it('gives no reason for a command Claude gave none for', () => {
  const asked = text('Do you want to proceed?');
  expect(leave('PowerShell command', quote('Run shell command'), quote('ls'), asked)).toMatchObject(
    { to: 'run', about: null, command: ['ls'] },
  );
});

it('finds the link a panel says it copied', () => {
  expect(copiedIn([text('Pin'), text('Copied https://claude.ai/artifact/1')])).toEqual({
    copied: 'https://claude.ai/artifact/1',
  });
  expect(copiedIn([text('Copied')])).toEqual({});
});

it('knows what a key does only by the key that does it', () => {
  expect(hintOf('esc', 'save and close').does).toBe('close');
  expect(hintOf('/', 'search').does).toBe('search');
  expect(hintOf('s', 'search')).toEqual({ chord: 's', action: 'search' });
});
