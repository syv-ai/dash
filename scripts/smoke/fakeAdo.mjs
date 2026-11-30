// A stand-in Azure DevOps for the smoke fixture's third project, whose remote
// is on dev.azure.com: the instance sends that organization's requests here
// (DASH_ADO_ORIGIN, honoured by a dev run only), so nothing reaches Azure and
// the `az` stub's token goes nowhere real. Every answer names the tenant, as
// Azure DevOps' do; a request without the stub's token is refused, as an
// anonymous one is. With it, the pull-request listing has PR #9 from the
// task's `feature` branch, and every other read is empty.

import { createServer } from 'node:http';

/** The tenant the stand-in names: what `az login --tenant` should carry. */
export const FAKE_ADO_TENANT = '5d1e2f3a-4b5c-4d6e-8f70-81920a1b2c3d';
/** The token the signed-in `az` stub prints (fixture.mjs). */
export const FAKE_ADO_TOKEN = 'smoke-entra-token';
/** The PR the listing has. */
export const FAKE_ADO_PR = { number: 9, title: 'Smoke ADO PR' };

const PR = {
  pullRequestId: FAKE_ADO_PR.number,
  title: FAKE_ADO_PR.title,
  status: 'active',
  isDraft: false,
  sourceRefName: 'refs/heads/feature',
  targetRefName: 'refs/heads/main',
  createdBy: { displayName: 'Smoke' },
  repository: { project: { id: 'smoke-project-id' } },
};

/** Start the stand-in on a free local port; resolves with its origin and `close`. */
export function startFakeAdo() {
  const server = createServer((req, res) => {
    const json = (status, body) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'x-vss-resourcetenant': FAKE_ADO_TENANT,
      });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${FAKE_ADO_TOKEN}`) {
      json(401, { message: 'TF400813: The user is not authorized to access this resource.' });
      return;
    }
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path.endsWith('/_apis/connectionData')) {
      json(200, { authenticatedUser: { id: '6a7b8c9d-0e1f-4a2b-8c3d-4e5f60718293' } });
    } else if (/\/pullrequests$/i.test(path)) {
      json(200, { count: 1, value: [PR] });
    } else {
      json(200, { count: 0, value: [] });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}
