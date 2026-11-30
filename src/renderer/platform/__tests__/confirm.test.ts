import { describe, expect, it, vi } from 'vitest';
import { confirm, confirmQueue, confirmWith } from '../confirm';

const ask = { message: 'Discard the changes?', confirmLabel: 'Discard' };

describe('platform confirm', () => {
  it("confirm resolves with the host's answer, and leaves the queue when the host closes it", async () => {
    const yes = confirm(ask);
    const asked = confirmQueue.pending()!;
    asked.settle({ confirmed: true, checked: false });
    await expect(yes).resolves.toBe(true);
    expect(confirmQueue.pending()).toBe(asked);
    asked.close();
    expect(confirmQueue.pending()).toBeNull();

    const no = confirm(ask);
    confirmQueue.pending()!.settle({ confirmed: false, checked: false });
    await expect(no).resolves.toBe(false);
    confirmQueue.pending()!.close();
  });

  it('a newer ask cancels an unanswered one', async () => {
    const first = confirm(ask);
    const second = confirm({ ...ask, message: 'Delete the task?' });
    await expect(first).resolves.toBe(false);
    expect(confirmQueue.pending()!.message).toBe('Delete the task?');
    confirmQueue.pending()!.settle({ confirmed: true, checked: false });
    await expect(second).resolves.toBe(true);
    confirmQueue.pending()!.close();
  });

  it('a newer ask while an answered one closes keeps that answer', async () => {
    const first = confirm(ask);
    const closing = confirmQueue.pending()!;
    closing.settle({ confirmed: true, checked: false });
    const second = confirm({ ...ask, message: 'Delete the task?' });
    await expect(first).resolves.toBe(true);
    // The closing one's late close leaves the newer ask up.
    closing.close();
    expect(confirmQueue.pending()!.message).toBe('Delete the task?');
    confirmQueue.pending()!.settle({ confirmed: false, checked: false });
    await expect(second).resolves.toBe(false);
    confirmQueue.pending()!.close();
  });

  it('confirmWith resolves both answers as the host gives them, a ticked Cancel included', async () => {
    const remember = { ...ask, checkbox: "Don't ask again" };
    const ticked = confirmWith(remember);
    expect(confirmQueue.pending()!.checkbox).toBe("Don't ask again");
    confirmQueue.pending()!.settle({ confirmed: true, checked: true });
    await expect(ticked).resolves.toEqual({ confirmed: true, checked: true });
    confirmQueue.pending()!.close();

    const tickedCancel = confirmWith(remember);
    confirmQueue.pending()!.settle({ confirmed: false, checked: true });
    await expect(tickedCancel).resolves.toEqual({ confirmed: false, checked: true });
    confirmQueue.pending()!.close();
  });

  it('is asking from the ask until its answer, not while it closes', async () => {
    expect(confirmQueue.asking()).toBe(false);
    const first = confirm(ask);
    expect(confirmQueue.asking()).toBe(true);
    confirmQueue.pending()!.settle({ confirmed: true, checked: false });
    await first;
    expect(confirmQueue.asking()).toBe(false);
    confirmQueue.pending()!.close();
    expect(confirmQueue.asking()).toBe(false);
  });

  it('a checkbox is asked only through confirmWith, which reports it', () => {
    // @ts-expect-error: `confirm` answers a boolean, so its checkbox would go unread.
    void confirm({ ...ask, checkbox: "Don't ask again" });
    confirmQueue.pending()!.settle({ confirmed: false, checked: false });
    confirmQueue.pending()!.close();
  });

  it('a newer ask cancels an unanswered confirmWith unticked', async () => {
    const first = confirmWith({ ...ask, checkbox: "Don't ask again" });
    const second = confirm(ask);
    await expect(first).resolves.toEqual({ confirmed: false, checked: false });
    confirmQueue.pending()!.settle({ confirmed: true, checked: false });
    await expect(second).resolves.toBe(true);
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
