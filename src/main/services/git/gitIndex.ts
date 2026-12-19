import { unlinkSync, promises as fsPromises } from 'fs';
import { join } from 'path';
import { gitRead, gitWrite } from './gitCommand';

/** Stage files in one git call: all or none, and no race on `.git/index.lock`. */
export async function stageFiles(cwd: string, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) return;
  await gitWrite(cwd, ['add', '--', ...filePaths]);
}

/** Stage every changed file. */
export async function stageAllChanges(cwd: string): Promise<void> {
  await gitWrite(cwd, ['add', '-A']);
}

/** Unstage files in one git call. */
export async function unstageFiles(cwd: string, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) return;
  await gitWrite(cwd, ['reset', 'HEAD', '--', ...filePaths]);
}

/** Unstage everything. */
export async function unstageAllChanges(cwd: string): Promise<void> {
  await gitWrite(cwd, ['reset', 'HEAD']);
}

/** Discard changes to files: one `git checkout` for the tracked, unlinks for the untracked. */
export async function discardFiles(cwd: string, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) return;
  // `-z`: verbatim paths (core.quotePath would quote unusual ones and break
  // the match against filePaths).
  const statusOut = await gitRead(cwd, ['status', '--porcelain', '-z', '--', ...filePaths]);
  const untracked = new Set<string>();
  for (const entry of statusOut.split('\0')) {
    if (entry.startsWith('?? ')) {
      untracked.add(entry.slice(3));
    }
  }
  const tracked = filePaths.filter((p) => !untracked.has(p));
  if (tracked.length > 0) {
    await gitWrite(cwd, ['checkout', 'HEAD', '--', ...tracked]);
  }
  for (const p of untracked) {
    try {
      unlinkSync(join(cwd, p));
    } catch {
      // Already gone or unwritable — keep going.
    }
  }
}

/** Append a path to the root `.gitignore` unless it is already listed. */
export async function addToGitignore(cwd: string, relPath: string): Promise<void> {
  const gitignorePath = join(cwd, '.gitignore');
  let existing = '';
  try {
    existing = await fsPromises.readFile(gitignorePath, 'utf8');
  } catch {
    // Doesn't exist yet — we'll create it.
  }
  const lines = existing.split('\n');
  const trimmed = lines.map((l) => l.trim());
  if (trimmed.includes(relPath)) return;
  const needsLeadingNewline = existing.length > 0 && !existing.endsWith('\n');
  const next = `${existing}${needsLeadingNewline ? '\n' : ''}${relPath}\n`;
  await fsPromises.writeFile(gitignorePath, next, 'utf8');
}
