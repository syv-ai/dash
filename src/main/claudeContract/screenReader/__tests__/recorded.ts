import { readFileSync } from 'fs';
import path from 'path';
import { parseScreen } from '../parseScreen';
import type { Panel } from '@shared/conversation/panel';
import type { Frame, Screen } from '../types';

/** The screens `pnpm parity` recorded from Claude Code. */
export const SCREENS = path.join(__dirname, 'screens');
export const SESSION = 'parity session';

export function screenOf(name: string): Screen {
  const [head = '', ...lines] = readFileSync(path.join(SCREENS, `${name}.screen.txt`), 'utf8')
    .trimEnd()
    .split('\n');
  const [x = 0, y = 0] = head.replace('cursor ', '').split(',').map(Number);
  return { lines, cursor: { x, y } };
}

export const frameOf = (name: string): Frame => parseScreen(screenOf(name), SESSION);

export function panelOf(name: string): Panel {
  const frame = frameOf(name);
  if (frame.kind !== 'panel') throw new Error(`${name} reads as the message box`);
  return frame.panel;
}
