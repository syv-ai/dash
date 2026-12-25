import { readFileSync } from 'fs';
import * as path from 'path';

/** A script of the renderer's build, as a sent frame names it. */
const RENDERER_SCRIPT = /^app:\/(dist\/renderer\/assets\/[\w-][\w.-]*\.js)$/;

/** The line the bundler ends each script with (`sourcemapDebugIds`, vite.config.ts). */
const DEBUG_ID = /^\/\/# debugId=([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/im;

/** By the script's path: a script never changes while its Dash runs. */
const chunkIds = new Map<string, string | undefined>();

/**
 * What PostHog finds the source map of a renderer frame's file by: the debug id
 * the build wrote in both. None for any other file, or a build that wrote none.
 */
export function rendererChunkId(file: string, appRoot: string): string | undefined {
  const script = RENDERER_SCRIPT.exec(file)?.[1];
  if (!script) return undefined;
  const scriptPath = path.join(appRoot, script);
  if (!chunkIds.has(scriptPath)) chunkIds.set(scriptPath, readDebugId(scriptPath));
  return chunkIds.get(scriptPath);
}

/** Whole, not its tail alone: Electron copies a file out of the asar to open it, but reads one in place. */
function readDebugId(scriptPath: string): string | undefined {
  try {
    return DEBUG_ID.exec(readFileSync(scriptPath, 'utf-8').slice(-200))?.[1];
  } catch {
    return undefined;
  }
}
