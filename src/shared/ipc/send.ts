/**
 * Every channel the renderer sends main without awaiting an answer: the bridge
 * method that sends it and the arguments, which cross IPC unchanged.
 */
export interface SendMap {
  'pty:input': { method: 'ptyInput'; args: [args: { id: string; data: string }] };
  'pty:resize': { method: 'ptyResize'; args: [args: { id: string; cols: number; rows: number }] };
}

export type SendChannel = keyof SendMap;
