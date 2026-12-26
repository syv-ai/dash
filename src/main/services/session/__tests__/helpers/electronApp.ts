/** What a session's start asks of Electron, for `vi.mock('electron', () => import(…))`: outside an
 *  app the package has no `app`. */
export const app = { getPath: () => '/data/Dash' };
