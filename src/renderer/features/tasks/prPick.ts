/**
 * The PR a New task dialog opens on (a task started from the project page's
 * Pull requests). Opening the dialog from a PR starts fetching its head into
 * a local branch; the dialog and its branch picker read how that went.
 */
import { errorText } from '@renderer/lib';
import { create } from 'zustand';
import { caught } from '@shared/caught';
import type { PullRequest } from '@shared/pr';
import { preparePrBranch, type PreparedPr, type PrSource } from './resources';

export type PrPick = { projectId: string; pr: PullRequest } & (
  | { status: 'preparing' }
  | { status: 'ready'; prepared: PreparedPr }
  | { status: 'error'; error: string }
);

export const usePrPick = create<{ pick: PrPick | null }>(() => ({ pick: null }));

/**
 * The dialog opens on `start`'s PR, or on none (null). Its head is fetched
 * now; the result is kept only while that opening is still the current one.
 */
export function startPrPick(start: PrSource | null): void {
  if (!start) {
    usePrPick.setState({ pick: null });
    return;
  }
  const { projectId, cwd, pr } = start;
  const pick: PrPick = { projectId, pr, status: 'preparing' };
  usePrPick.setState({ pick });
  const settle = (next: PrPick) => {
    if (usePrPick.getState().pick === pick) usePrPick.setState({ pick: next });
  };
  preparePrBranch({ projectId, cwd, pr }).then(
    (prepared) => settle({ projectId, pr, status: 'ready', prepared }),
    (err: unknown) => {
      caught('prPick.prepare', err);
      settle({ projectId, pr, status: 'error', error: errorText(err) });
    },
  );
}
