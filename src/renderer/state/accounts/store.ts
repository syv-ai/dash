/** The person's Claude accounts (`accounts:list`), the default first; read again as main says they changed. */
import { create } from 'zustand';
import { DEFAULT_ACCOUNT_ID, type Account } from '@shared/accounts';
import { caught } from '@shared/caught';
import { levelReading } from './levels';
import { accountTaskCounts } from './taskCounts';
import { bus, createGeneration, request, type StoreModule } from '@renderer/platform';

/** The one account that is always there, as main first names it. */
const DEFAULT_ALONE: readonly Account[] = [
  { id: DEFAULT_ACCOUNT_ID, name: 'Default', configDir: null },
];

/** Empty until main has answered. */
export const useAccounts = create<{ accounts: readonly Account[] }>(() => ({ accounts: [] }));

const reads = createGeneration();

async function read(): Promise<void> {
  const token = reads.begin();
  try {
    const accounts = await request('accounts:list');
    if (token.current) useAccounts.setState({ accounts });
  } catch (err) {
    if (token.current && useAccounts.getState().accounts.length === 0) {
      useAccounts.setState({ accounts: DEFAULT_ALONE });
    }
    caught('accounts.list', err, 'the accounts shown may be out of date');
  }
}

export const accountsModule: StoreModule = {
  name: 'accounts',
  after: ['platform'],
  init({ add }) {
    add(
      bus.on('accounts:changed', () => {
        accountTaskCounts.invalidate();
        void read();
      }),
    );
    add(
      bus.on('levels:changed', ({ key }) => {
        levelReading.invalidate((k) => k.key === key);
        accountTaskCounts.invalidate();
      }),
    );
    add(
      bus.on('task:changed', () => {
        // A task moved under another main task inherits from that one.
        levelReading.invalidate((k) => k.place.scope === 'task');
        accountTaskCounts.invalidate();
      }),
    );
    void read();
  },
};
