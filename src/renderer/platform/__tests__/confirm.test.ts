import { describe, expect, it, vi } from 'vitest';
import { confirm, confirmQueue } from '../confirm';

const ask = { message: 'Discard the changes?', confirmLabel: 'Discard' };

describe('platform confirm', () => {
  it("confirm resolves with the host's answer, and leaves the queue when the host closes it", async () => {
    const yes = confirm(ask);
    const asked = confirmQueue.pending()!;
    asked.settle(true);
    await expect(yes).resolves.toBe(true);
    expect(confirmQueue.pending()).toBe(asked);
    asked.close();
    expect(confirmQueue.pending()).toBeNull();

    const no = confirm(ask);
    confirmQueue.pending()!.settle(false);
    await expect(no).resolves.toBe(false);
    confirmQueue.pending()!.close();
  });

  it('a newer ask cancels an unanswered one', async () => {
    const first = confirm(ask);
    const second = confirm({ ...ask, message: 'Delete the task?' });
    await expect(first).resolves.toBe(false);
    expect(confirmQueue.pending()!.message).toBe('Delete the task?');
    confirmQueue.pending()!.settle(true);
    await expect(second).resolves.toBe(true);
    confirmQueue.pending()!.close();
  });

  it('a newer ask while an answered one closes keeps that answer', async () => {
    const first = confirm(ask);
    const closing = confirmQueue.pending()!;
    closing.settle(true);
    const second = confirm({ ...ask, message: 'Delete the task?' });
    await expect(first).resolves.toBe(true);
    // The closing one's late close leaves the newer ask up.
    closing.close();
    expect(confirmQueue.pending()!.message).toBe('Delete the task?');
    confirmQueue.pending()!.settle(false);
    await expect(second).resolves.toBe(false);
    confirmQueue.pending()!.close();
  });

  it('tells its subscribers when the pending ask changes', () => {
    const listener = vi.fn();
    const stop = confirmQueue.subscribe(listener);
    void confirm(ask);
    expect(listener).toHaveBeenCalledTimes(1);
    confirmQueue.pending()!.close();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    void confirm(ask);
    expect(listener).toHaveBeenCalledTimes(2);
    confirmQueue.pending()!.close();
  });
});
