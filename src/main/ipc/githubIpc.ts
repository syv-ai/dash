import { githubContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { GithubService } from '@main/services/forge';

export function registerGithubIpc(): void {
  implement(githubContract, {
    'github:checkAvailable': () => GithubService.checkAvailableAfresh(),
    'github:searchIssues': (_event, cwd, query) => GithubService.searchIssues(cwd, query),
  });
}
