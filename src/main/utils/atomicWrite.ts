import * as crypto from 'crypto';
import * as fs from 'fs';

type AtomicWriteOptions = { mode?: number };

/** A sibling of `file` no one else names, for the write to land in first. */
const tmpBeside = (file: string) =>
  `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;

/**
 * Write `data` to `file` via a sibling tmp file and a rename, so a reader (or
 * a crash mid-write) never sees a partial file. With `mode`, the file is
 * created with it and chmod'ed to it, since the umask may have masked bits off
 * the create mode. The tmp file is removed best-effort when anything fails.
 * The parent directory must exist.
 */
export function writeFileAtomic(
  file: string,
  data: string | Buffer,
  opts: AtomicWriteOptions = {},
): void {
  const tmp = tmpBeside(file);
  try {
    if (opts.mode === undefined) {
      fs.writeFileSync(tmp, data);
    } else {
      fs.writeFileSync(tmp, data, { mode: opts.mode });
      fs.chmodSync(tmp, opts.mode);
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/** `writeFileAtomic` off the event loop, for a write as large as a file the
 *  person edits rather than a small config file. */
export async function writeFileAtomicAsync(
  file: string,
  data: string | Buffer,
  opts: AtomicWriteOptions = {},
): Promise<void> {
  const tmp = tmpBeside(file);
  try {
    if (opts.mode === undefined) {
      await fs.promises.writeFile(tmp, data);
    } else {
      await fs.promises.writeFile(tmp, data, { mode: opts.mode });
      await fs.promises.chmod(tmp, opts.mode);
    }
    await fs.promises.rename(tmp, file);
  } catch (err) {
    await fs.promises.rm(tmp, { force: true });
    throw err;
  }
}
