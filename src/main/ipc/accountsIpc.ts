import { shell } from 'electron';
import { accountsContract } from '@shared/ipc/contracts';
import { accountsService, readAccountSignIn } from '@main/services/claude';
import { startSignIn } from '@main/services/session';
import { countTasksByAccount, removeAccount } from '@main/services/tasks';
import { implement } from './implement';
import { knownHome } from './known';

export function registerAccountsIpc(): void {
  implement(accountsContract, {
    'accounts:list': () => [...accountsService.list()],
    'accounts:add': (_event, input) => accountsService.add(input),
    'accounts:rename': (_event, { id, name }) => accountsService.rename(id, name),
    'accounts:remove': (_event, { id }) => removeAccount(id),
    'accounts:countTasks': () => countTasksByAccount(),
    'accounts:showFolder': (_event, { id }) => shell.showItemInFolder(knownHome(id).configDir()),
    'accounts:readSignIn': (_event, { id }) => readAccountSignIn(knownHome(id)),
    'accounts:startSignIn': (event, { id, cols, rows }) =>
      startSignIn(knownHome(id), { cols, rows, owner: event.sender }),
  });
}
