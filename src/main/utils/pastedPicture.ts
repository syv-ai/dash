import { mkdtemp, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * Writes a pasted picture to a file of its own, for a message to name. The
 * system clears it away: a session may read it long after the message went, so
 * Dash can't tell when it is done with. Its folder is the person's alone, as a
 * temporary folder can be everybody's.
 */
export async function savePastedPicture(png: Buffer): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'dash-pasted-'));
  const time = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
  const path = join(folder, `pasted-${time}.png`);
  await writeFile(path, png);
  return path;
}
