// CDP for the perf commands, on scripts/cdp/client.mjs: the renderer's page
// target, main's inspector (perf up --inspect), the page scripts in ./page, a
// trace and a CPU profile. The page runs only those fixed files, with JSON
// arguments: no command takes code to evaluate.

import { readFileSync } from 'node:fs';
import { connect, evaluate, openSocket, targets } from '../cdp/client.mjs';

/** The instance's renderer. */
export const connectRenderer = (state) =>
  connect(state.cdpPort, (url) => url.startsWith(state.devUrl));

/** Main's inspector: only on an instance started with `perf up --inspect`. */
export async function connectMain(state) {
  if (!state.inspectPort) throw new Error('main has no inspector: restart with perf up --inspect');
  const [target] = await targets(state.inspectPort);
  return openSocket(target.webSocketDebuggerUrl);
}

/**
 * Run ./page/<name>.js, which declares `async function run(args)`, in the page
 * with JSON-able `args`, and return its JSON-able result.
 */
export async function runPage(session, name, args = null) {
  const source = readFileSync(new URL(`./page/${name}.js`, import.meta.url), 'utf8');
  try {
    return await evaluate(
      session,
      `(() => {\n${source}\nreturn run(${JSON.stringify(args)});\n})()`,
    );
  } catch (error) {
    throw new Error(`page/${name}.js: ${error.message}`);
  }
}

/** Trace `categories` across the app's processes while `drive` runs; resolves with the events. */
export async function recordTrace(session, categories, drive) {
  const events = [];
  let complete;
  const completed = new Promise((resolve) => (complete = resolve));
  session.on('Tracing.dataCollected', ({ value }) => events.push(...value));
  session.on('Tracing.tracingComplete', complete);
  await session.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: { recordMode: 'recordContinuously', includedCategories: categories },
  });
  await drive();
  await session.send('Tracing.end');
  await completed;
  return events;
}

/** A sampled CPU profile of `session`'s process (renderer or main) while `drive` runs. */
export async function recordProfile(session, drive, intervalUs = 200) {
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval', { interval: intervalUs });
  await session.send('Profiler.start');
  await drive();
  return (await session.send('Profiler.stop')).profile;
}
