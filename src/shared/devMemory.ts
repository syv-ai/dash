/**
 * The dev memory log (D205): a dev run's main writes a sample a minute and
 * every lifecycle event to `<userData>/memory-log.jsonl`, and the renderer
 * sends its own figures and events over two dev-only send channels.
 * `pnpm memlog` reads the file.
 */

/** A renderer's figures, flat: `heap.usedMB`, `terminals.count`, … */
export type RendererMemoryReport = Record<string, number>;

/** Extra fields an event carries: ids and counts, never paths. */
export type DevMemoryFields = Record<string, string | number | boolean>;

export interface DevMemoryEvent {
  name: string;
  fields?: DevMemoryFields;
}
