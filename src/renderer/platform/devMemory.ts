/**
 * The renderer's half of the dev memory log (D205): a report a minute and the
 * lifecycle events that explain a jump in it, sent to main, which merges the
 * latest report into its sample. Off until `startDevMemory`, which only a dev
 * build's platform module calls, so every `devMemoryEvent` and probe is inert
 * in a packaged build.
 */
import type { DevMemoryFields, RendererMemoryReport } from '@shared/devMemory';
import { clock } from './clock';
import { ipc } from './ipc';
import { resourceEntryCount } from './resource';

/** A feature's own figures, reported under its name (`terminals.count`). */
export type DevMemoryProbe = () => Record<string, number>;

const MB = 1024 * 1024;
const probes = new Map<string, DevMemoryProbe>();
let started = false;
let measuresAtClear = 0;

/** Chromium's non-standard heap figures. */
type ChromiumPerformance = Performance & {
  memory?: { usedJSHeapSize: number; totalJSHeapSize: number };
};

/** A lifecycle event for the memory log: ids and counts, never paths. */
export function devMemoryEvent(name: string, fields?: DevMemoryFields): void {
  if (started) ipc().devMemoryEvent({ name, fields });
}

/** Add `probe`'s figures to every report, under `name`; returns the removal. */
export function devMemoryProbe(name: string, probe: DevMemoryProbe): () => void {
  probes.set(name, probe);
  return () => {
    if (probes.get(name) === probe) probes.delete(name);
  };
}

/** How many React measures D193's minute clear found: the growth it stops. */
export function noteMeasuresCleared(count: number): void {
  measuresAtClear = count;
}

/** This minute's report: the JS heap, the DOM, the measures, the resource
 *  caches and every probe. A probe that throws is left out of it. */
export function devMemoryReport(): RendererMemoryReport {
  const report: RendererMemoryReport = {
    domNodes: document.getElementsByTagName('*').length,
    measuresAtClear,
    resourceKeys: resourceEntryCount(),
  };
  const heap = (performance as ChromiumPerformance).memory;
  if (heap) {
    report['heap.usedMB'] = Math.round(heap.usedJSHeapSize / MB);
    report['heap.totalMB'] = Math.round(heap.totalJSHeapSize / MB);
  }
  for (const [name, probe] of probes) {
    try {
      for (const [field, value] of Object.entries(probe())) report[`${name}.${field}`] = value;
    } catch (error) {
      console.warn(`[devMemory] probe ${name} failed`, error);
    }
  }
  return report;
}

/** Start sending: a report a minute, hidden or not, and every event from here. */
export function startDevMemory(): () => void {
  started = true;
  const stop = clock.every(60_000, () => ipc().devMemoryReport(devMemoryReport()), {
    pauseWhen: 'never',
  });
  return () => {
    started = false;
    stop();
  };
}
