/** The person's Claude accounts (`accounts:list`), the default first; read again as main says they changed. */
import { create } from 'zustand';
import type { Account } from '@shared/accounts';
import { caught } from '@shared/caught';
import { levelReading } from './levels';
import { bus, createGeneration, request, type StoreModule } from '@renderer/platform';

export const useAccounts = create<{ accounts: readonly Account[] }>(() => ({ accounts: [] }));

const reads = createGeneration();

async function read(): Promise<void> {
  const token = reads.begin();
  try {
    const accounts = await request('accounts:list');
    if (token.current) useAccounts.setState({ accounts });
  } catch (err) {
    caught('accounts.list', err, 'the accounts shown may be out of date');
  }
}

export const accountsModule: StoreModule = {
  name: 'accounts',
  after: ['platform'],
  init({ add }) {
    add(bus.on('accounts:changed', () => void read()));
    add(bus.on('levels:changed', ({ key }) => levelReading.invalidate((k) => k.key === key)));
    // A task moved under another main task inherits from that one.
    add(bus.on('task:changed', () => levelReading.invalidate((k) => k.place.scope === 'task')));
    void read();
  },
};
