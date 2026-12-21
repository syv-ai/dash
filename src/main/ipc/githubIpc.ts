import { githubContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { knownProject } from './known';
import { checkGithubAvailableAfresh, searchProjectGithubIssues } from '@main/services/forge';

export function registerGithubIpc(): void {
  implement(githubContract, {
    'github:checkAvailable': () => checkGithubAvailableAfresh(),
    'github:searchIssues': (_event, projectId, query) =>
      searchProjectGithubIssues(knownProject({ id: projectId }), query),
  });
}
