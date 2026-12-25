import { git } from './gitCommand';
import { caught } from '@shared/caught';
import type {
  CommitDetail,
  CommitGraphData,
  CommitNode,
  CommitRef,
  GraphCommit,
  GraphConnection,
} from '@shared/git';

/** A commit as `parseCommit` reads it: hash, short hash, parents, author, time, subject, refs. */
const COMMIT_FORMAT = '%H%x00%h%x00%P%x00%an%x00%at%x00%s%x00%D';

/** A page of the commit graph: `limit` commits after `skip`, laid out in lanes. */
export async function getCommitGraph(cwd: string, limit = 150, skip = 0): Promise<CommitGraphData> {
  const args = [
    'log',
    '--all',
    '--topo-order',
    `--max-count=${limit}`,
    `--skip=${skip}`,
    `--format=${COMMIT_FORMAT}`,
  ];

  let output: string;
  try {
    output = await git(cwd, args);
  } catch {
    return { commits: [], totalCount: 0, maxLanes: 0 };
  }

  const lines = output.split('\n').filter(Boolean);
  const commits = lines.map((line) => parseCommit(line));

  const graphCommits = assignLanes(commits);

  let totalCount = commits.length + skip;
  if (commits.length === limit) {
    try {
      const countOut = await git(cwd, ['rev-list', '--all', '--count']);
      totalCount = parseInt(countOut.trim(), 10) || totalCount;
    } catch (err) {
      // keep estimate
      caught('commitGraph.count', err);
    }
  }

  const maxLanes = graphCommits.reduce((max, gc) => Math.max(max, gc.lane + 1), 0);
  return { commits: graphCommits, totalCount, maxLanes };
}

/** One line of `COMMIT_FORMAT` output. */
function parseCommit(line: string): CommitNode {
  const parts = line.split('\0');
  return {
    hash: parts[0]!,
    shortHash: parts[1]!,
    parents: parts[2] ? parts[2].split(' ') : [],
    authorName: parts[3]!,
    authorDate: parseInt(parts[4]!, 10) || 0,
    subject: parts[5]!,
    refs: parseRefs(parts[6] || ''),
  };
}

/** One commit with its body and its diff stat against its first parent. */
export async function getCommitDetail(cwd: string, hash: string): Promise<CommitDetail> {
  const out = await git(cwd, ['log', '-1', `--format=${COMMIT_FORMAT}`, hash]);
  const commit = parseCommit(out.trim());

  let body = '';
  try {
    body = (await git(cwd, ['log', '-1', '--format=%b', hash])).trim();
  } catch {
    // no body
  }

  let additions = 0;
  let deletions = 0;
  let filesChanged = 0;
  try {
    const statOut = await git(cwd, ['diff', '--shortstat', `${hash}~1`, hash]);
    const match = statOut.match(
      /(?<!\d)(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/,
    );
    if (match) {
      filesChanged = parseInt(match[1]!, 10) || 0;
      additions = parseInt(match[2] ?? '', 10) || 0;
      deletions = parseInt(match[3] ?? '', 10) || 0;
    }
  } catch (err) {
    // root commit or error
    caught('commitGraph.stat', err);
  }

  return { commit, body, stats: { additions, deletions, filesChanged } };
}

function parseRefs(refStr: string): CommitRef[] {
  if (!refStr.trim()) return [];
  return refStr
    .split(',')
    .map((r) => {
      const trimmed = r.trim();
      if (trimmed.startsWith('HEAD -> ')) {
        return { name: trimmed.replace('HEAD -> ', ''), type: 'head' as const };
      }
      if (trimmed === 'HEAD') {
        return { name: 'HEAD', type: 'head' as const };
      }
      if (trimmed.startsWith('tag: ')) {
        return { name: trimmed.replace('tag: ', ''), type: 'tag' as const };
      }
      if (trimmed.includes('/')) {
        return { name: trimmed, type: 'remote' as const };
      }
      return { name: trimmed, type: 'local' as const };
    })
    .filter((r) => r.name !== 'origin/HEAD');
}

function assignLanes(commits: CommitNode[]): GraphCommit[] {
  const result: GraphCommit[] = [];
  // Maps commit hash → { column, color }
  const activeLanes = new Map<string, { column: number; color: number }>();
  const freeColumns: number[] = [];
  let nextColumn = 0;
  let nextColor = 0;

  const rowIndex = new Map<string, number>();
  for (let i = 0; i < commits.length; i++) {
    rowIndex.set(commits[i]!.hash, i);
  }

  for (let row = 0; row < commits.length; row++) {
    const commit = commits[row]!;
    const connections: GraphConnection[] = [];

    let lane: { column: number; color: number };
    if (activeLanes.has(commit.hash)) {
      lane = activeLanes.get(commit.hash)!;
      activeLanes.delete(commit.hash);
    } else {
      const col = freeColumns.length > 0 ? freeColumns.shift()! : nextColumn++;
      lane = { column: col, color: nextColor++ % 8 };
    }

    for (let pi = 0; pi < commit.parents.length; pi++) {
      const parentHash = commit.parents[pi]!;
      const parentRow = rowIndex.get(parentHash);

      if (activeLanes.has(parentHash)) {
        // Parent already has a lane — draw merge line to it
        const parentLane = activeLanes.get(parentHash)!;
        connections.push({
          fromColumn: lane.column,
          toColumn: parentLane.column,
          fromRow: row,
          toRow: parentRow ?? row + 1,
          color: pi === 0 ? lane.color : parentLane.color,
          type: pi === 0 ? 'straight' : 'merge-in',
        });
      } else if (parentRow !== undefined) {
        // Parent is in our commit list — assign lane
        if (pi === 0) {
          // First parent inherits this commit's lane
          activeLanes.set(parentHash, { column: lane.column, color: lane.color });
          connections.push({
            fromColumn: lane.column,
            toColumn: lane.column,
            fromRow: row,
            toRow: parentRow,
            color: lane.color,
            type: 'straight',
          });
        } else {
          const col = freeColumns.length > 0 ? freeColumns.shift()! : nextColumn++;
          const color = nextColor++ % 8;
          activeLanes.set(parentHash, { column: col, color });
          connections.push({
            fromColumn: lane.column,
            toColumn: col,
            fromRow: row,
            toRow: parentRow,
            color,
            type: 'merge-out',
          });
        }
      }
    }

    // If this commit has no parents continuing, free the column
    if (commit.parents.length === 0 || !commit.parents.some((p) => rowIndex.has(p))) {
      // Only free if no parent will reuse it
      const columnStillActive = [...activeLanes.values()].some((l) => l.column === lane.column);
      if (!columnStillActive) {
        freeColumns.push(lane.column);
      }
    }

    result.push({
      commit,
      lane: lane.column,
      laneColor: lane.color,
      connections,
    });
  }

  return result;
}
