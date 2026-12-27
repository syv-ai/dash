import * as fs from 'fs';
import type { Artifact } from '@shared/conversation/artifact';
import type { StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import { telemetryService } from '@main/services/telemetry';
import { isMissing, sessionTranscriptPath } from '@main/services/claude';
import { ArtifactLines, type ArtifactWord } from './artifactLines';

const CHUNK_BYTES = 1024 * 1024;
const NEWLINE = 0x0a;
/** Transcripts whose artifacts are kept to read on from. */
const FILES_KEPT = 8;

/** What was read of a transcript: up to where, and its artifacts by address, the one last heard of last. */
interface ReadSoFar {
  end: number;
  lines: ArtifactLines;
  artifacts: Map<string, Named>;
}

/** An artifact as a transcript names it, and how often it did. */
type Named = Pick<Artifact, 'url' | 'title'> & { mentions: number };

const nothingRead = (): ReadSoFar => ({ end: 0, lines: new ArtifactLines(), artifacts: new Map() });

const read = new Map<string, ReadSoFar>();
/** The reads under way, by file: two at once would each take the same lines in. */
const reading = new Map<string, Promise<ReadSoFar>>();

/**
 * The artifacts of the conversation in a task's session, the latest first: made,
 * changed or attached in it. Its whole transcript names them, of which the page
 * reads only the end, so this reads all of it once and then what is new.
 * With those detached, which a watch may still name.
 */
export async function readArtifacts(task: StoredTask): Promise<Artifact[]> {
  const named = await artifactsOf(task);
  const detached = databaseService.getDetachedArtifacts(task.id);
  const unnamed = Object.keys(detached).filter((url) => !named.has(url));
  return [
    ...[...named.values()].reverse().map(({ url, title, mentions }) => {
      const since = detached[url];
      const before = since?.sessionId === task.sessionId ? since.mentions : 0;
      return { url, title, isDetached: mentions <= before };
    }),
    ...unnamed.map((url) => ({ url, title: '', isDetached: true })),
  ];
}

/**
 * Takes an artifact off the task's conversation. In Dash alone: Claude Code's own
 * "Dismiss" does no more to the session, and is forgotten once that restarts.
 */
export async function detachArtifact(task: StoredTask, url: string): Promise<void> {
  const mentions = (await artifactsOf(task)).get(url)?.mentions ?? 0;
  databaseService.setDetachedArtifacts(task.id, {
    ...databaseService.getDetachedArtifacts(task.id),
    [url]: { sessionId: task.sessionId, mentions },
  });
  telemetryService.capture('conversation_artifact_detached');
}

/** The artifacts the task's session names; none before it has written anything. */
async function artifactsOf(task: StoredTask): Promise<ReadonlyMap<string, Named>> {
  const file = sessionTranscriptPath(task);
  return file ? artifactsIn(file) : new Map();
}

/**
 * The title of an artifact the task's conversation doesn't name, from the task's
 * other sessions, the latest first: a watch on it goes on in the next one. Null where none names it.
 */
export async function readArtifactTitle(task: StoredTask, url: string): Promise<string | null> {
  for (const { transcriptPath } of databaseService.getTaskSessions(task.id).reverse()) {
    const title = transcriptPath && (await artifactsIn(transcriptPath)).get(url)?.title;
    if (title) return title;
  }
  return null;
}

async function artifactsIn(file: string): Promise<ReadonlyMap<string, Named>> {
  const before = Promise.allSettled([reading.get(file)]);
  const next = before.then(() => readOn(file));
  reading.set(file, next);
  try {
    return (await next).artifacts;
  } finally {
    if (reading.get(file) === next) reading.delete(file);
  }
}

async function readOn(file: string): Promise<ReadSoFar> {
  let handle: fs.promises.FileHandle;
  try {
    handle = await fs.promises.open(file);
  } catch (err) {
    if (isMissing(err)) return nothingRead();
    throw err;
  }
  try {
    const { size } = await handle.stat();
    const held = read.get(file);
    // Shorter than before is a file written anew.
    const so = held && held.end <= size ? held : nothingRead();
    let rest = Buffer.alloc(0);
    for (let at = so.end; at < size; ) {
      const { buffer, bytesRead } = await handle.read(
        Buffer.alloc(CHUNK_BYTES),
        0,
        CHUNK_BYTES,
        at,
      );
      if (bytesRead === 0) break;
      at += bytesRead;
      const lines = Buffer.concat([rest, buffer.subarray(0, bytesRead)]);
      const whole = lines.lastIndexOf(NEWLINE) + 1;
      for (const line of lines.toString('utf8', 0, whole).split('\n')) {
        for (const word of so.lines.read(line)) take(so.artifacts, word);
      }
      so.end += whole;
      rest = lines.subarray(whole);
    }
    read.delete(file);
    read.set(file, so);
    if (read.size > FILES_KEPT) read.delete(read.keys().next().value!);
    return so;
  } finally {
    await handle.close();
  }
}

function take(artifacts: Map<string, Named>, { url, title, isGone }: ArtifactWord): void {
  const known = artifacts.get(url);
  artifacts.delete(url);
  if (isGone) return;
  const mentions = (known?.mentions ?? 0) + 1;
  artifacts.set(url, { url, title: title || known?.title || '', mentions });
}
