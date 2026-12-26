import { describe, it, expect } from 'vitest';
import type { Task } from '@shared/types';
import { archiveConfirm } from '../archiveConfirm';

const task = (name: string, isProtected = false) => ({ name, protected: isProtected }) as Task;

describe('archiveConfirm', () => {
  it('asks nothing for a task that is not protected and has none under it', () => {
    expect(archiveConfirm(task('fix'), [])).toBeNull();
  });

  it('names a protected task and its protection, with no box', () => {
    const c = archiveConfirm(task('spec', true), [])!;
    expect(c.title).toBe('Archive spec?');
    expect(c.message).toMatch(/^spec is protected: agents can't archive or delete it\./);
    expect(c.checkbox).toBeUndefined();
  });

  it('asks what becomes of the open tasks under it, and says when one is protected', () => {
    const c = archiveConfirm(task('release'), [task('a'), task('b', true)])!;
    expect(c.message).toMatch(/^2 open tasks are under it, 1 of them protected\./);
    expect(c.message).toContain('or they move out');
    expect(c.checkbox).toBe('Archive the 2 tasks under it too');
    expect(archiveConfirm(task('release'), [task('b', true)])!.message).toMatch(
      /^1 open task is under it, protected\./,
    );
  });
});
