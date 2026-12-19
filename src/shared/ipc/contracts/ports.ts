import { z } from 'zod';
import type { PortLiveness, TaskPort } from '../../ports';
import { invoke, returns, type DomainContract } from './define';

/** A task's workspace ports: the list, their liveness, opening one. Each takes the task's id but `ports:openUrl`. */
export const portsContract = {
  'ports:list': invoke([z.string()], returns<TaskPort[]>()),
  /** Set the task's ports up again from its `.dash/ports.json`. */
  'ports:refresh': invoke([z.string()], returns<TaskPort[]>()),
  /** A liveness snapshot, so a reloaded renderer needn't wait for the next probe. */
  'ports:getLiveness': invoke([z.string()], returns<Record<number, PortLiveness>>()),
  /** Open `http://localhost:<port>` in the browser. */
  'ports:openUrl': invoke([z.number().int().min(1).max(65535)]),
} satisfies DomainContract<'ports'>;
