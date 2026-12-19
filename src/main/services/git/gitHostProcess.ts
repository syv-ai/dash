import { runGitRequest, type GitRequest } from './gitRun';

// The git host's own process, which GitHost forks by path: it runs each git
// main asks for and posts the reply back under the request's id. Relative
// imports only, as main's path aliases aren't installed here.
process.parentPort.on('message', ({ data }: { data: { id: number; request: GitRequest } }) => {
  void runGitRequest(data.request).then((reply) =>
    process.parentPort.postMessage({ id: data.id, reply }),
  );
});
