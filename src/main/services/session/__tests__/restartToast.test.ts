import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@main/utils/broadcast');
import { broadcast } from '@main/utils/broadcast';
import { tellRestartFailures } from '../restartToast';

const failure = (n: number) => ({ taskId: `t${n}`, name: `Task ${n}`, reason: `No room ${n}` });
beforeEach(() => vi.mocked(broadcast).mockClear());

describe('tellRestartFailures', () => {
  it('tells of several at once: how many, the first reason, and all of them in full', () => {
    tellRestartFailures([failure(1), failure(2)]);
    expect(vi.mocked(broadcast).mock.calls).toEqual([
      [
        'app:toast',
        expect.objectContaining({
          title: "2 tasks didn't restart",
          description: 'Task 1: No room 1',
          whole: 'Task 1: No room 1\nTask 2: No room 2',
        }),
      ],
    ]);
  });

  it('tells of one by its name, and of none not at all', () => {
    tellRestartFailures([failure(1)]);
    tellRestartFailures([]);
    expect(vi.mocked(broadcast).mock.calls).toEqual([
      [
        'app:toast',
        expect.objectContaining({ title: "Task 1 didn't restart", description: 'No room 1' }),
      ],
    ]);
  });
});
