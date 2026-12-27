import * as path from 'path';
import { app } from 'electron';
import { isTokenFor, loadOrCreateSecret, mintToken } from '@main/utils/secretTokens';

/**
 * What tells the mod's posts for a task from anyone else's on this machine.
 * Not the control API's secret: that isn't there on Windows, nor for a task
 * without Dash access.
 */
let secret: Buffer | null = null;
const theSecret = () =>
  (secret ??= loadOrCreateSecret(path.join(app.getPath('userData'), 'live-mod-secret')));

const labelOf = (taskId: string) => `live:${taskId}`;

export const liveModToken = (taskId: string): string => mintToken(theSecret(), labelOf(taskId));

export const isLiveModToken = (taskId: string, token: string): boolean =>
  isTokenFor(theSecret(), labelOf(taskId), token);
