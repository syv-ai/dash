import { githubContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { checkGithubAvailableAfresh, searchGithubIssues } from '@main/services/forge';

export function registerGithubIpc(): void {
  implement(githubContract, {
    'github:checkAvailable': () => checkGithubAvailableAfresh(),
    'github:searchIssues': (_event, cwd, query) => searchGithubIssues(cwd, query),
  });
}
