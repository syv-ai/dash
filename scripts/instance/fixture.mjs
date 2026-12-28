// What a Dash instance of its own runs on, for smoke's fixture and perf's:
// an empty folder, the env that points the instance at it and nowhere else,
// the `claude`, `gh` and `az` stubs, and the database seeded from a plan
// (seedDb.cjs). Each fixture's plan names its projects, tasks and paths; the
// stubs are bash scripts: macOS and Linux.

import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMain, electronBin, ROOT } from './process.mjs';

/** The token the signed-in `az` stub prints, which smoke's stand-in Azure DevOps takes. */
export const FAKE_ADO_TOKEN = 'smoke-entra-token';

/** What the stub answers to `claude --version`: at or past MIN_CLAUDE_VERSION (claudeCli.ts). */
const STUB_CLAUDE_VERSION = '2.1.358';

/**
 * `env` without what would point a fixture's Electron at the caller's own Dash
 * or Claude Code session (a Dash task's DASH_CONTROL_DIR, DASH_TOKEN, …), or
 * run it as plain Node (ELECTRON_RUN_AS_NODE).
 */
export const withoutCaller = (env) =>
  Object.fromEntries(
    Object.entries(env).filter(
      ([name]) =>
        !name.startsWith('DASH_') &&
        name !== 'CLAUDE_CODE_PLUGIN_CACHE_DIR' &&
        name !== 'CLAUDE_CODE_PROJECT_DIR_NAME' &&
        name !== 'ELECTRON_RUN_AS_NODE',
    ),
  );

/** The env a dev instance runs on `plan`'s data with: `base` (the caller's)
 *  less the caller's own, then the fixture's; `adoOrigin` the stand-in Azure DevOps'. */
export function fixtureEnv(plan, devUrl, adoOrigin, base = process.env) {
  return {
    ...withoutCaller(base),
    // Ahead of yours: the instance's gh and az are the stubs, never your logins.
    PATH: [plan.cliDir, base.PATH].filter(Boolean).join(delimiter),
    // Dash keeps this PATH as given instead of putting the login shell's
    // ahead of the stubs (main's `launchEnv`).
    DASH_SKIP_SHELL_ENV: '1',
    DASH_ADO_ORIGIN: adoOrigin,
    DASH_USER_DATA_DIR: plan.userData,
    DASH_CLAUDE_BIN: plan.claudeBin,
    DASH_DEV_URL: devUrl,
    // Links open no app; `dash-smoke:` has one to name (main's linkOpenerDeps).
    DASH_LINKS_DRY_RUN: '1',
    // Claude Code's config root: Dash reads transcripts and jobs there, so not yours.
    CLAUDE_CONFIG_DIR: plan.claudeConfig,
  };
}

const shellQuote = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

/**
 * What an attached stub does: wait; or, given `busyFile` (the perf fixture's,
 * scripts/perf/fixture.mjs), stream a spinner and a line every 300 ms while
 * that file exists, as a working agent's terminal does.
 */
const attachLoop = (busyFile) =>
  busyFile
    ? `while true; do
      if [ -f ${shellQuote(busyFile)} ]; then
        for k in 1 2 3; do printf '\\e[s\\e[999;1H\\e[2K\\e[38;5;214m✢ Thinking… (%ss · ↓ %s tokens)\\e[0m\\e[u' $SECONDS $RANDOM; sleep 0.1; done
        printf '\\e[32m⏺\\e[0m Read(src/file%s.ts) \\e[2m%s lines\\e[0m lorem ipsum dolor sit amet\\r\\n' $RANDOM $RANDOM
      else sleep 1; fi
    done`
    : 'while true; do sleep 60; done';

/**
 * `claude auth status` for a task's folder: signed in as its plan names
 * (`authMethod`), else to a subscription.
 */
const authStatusCase = (tasks) => {
  const answer = (authMethod) =>
    shellQuote(
      JSON.stringify({
        loggedIn: true,
        authMethod,
        loginExpiresAt: null,
        configDirectory: '',
        email: 'smoke@example.com',
      }),
    );
  const named = tasks
    .filter((task) => task.authMethod)
    .map((task) => `      ${shellQuote(task.path)}) echo ${answer(task.authMethod)} ;;`);
  return `case "$(pwd -P)" in
${[...named, `      *) echo ${answer('claude.ai')} ;;`].join('\n')}
    esac`;
};

/** The file beside the `claude` stub that has its sessions draw as Dash reads a conversation. */
export const CONVERSATION_FLAG = 'as-conversations';

/** A job's session drawn that way, by the row the stub lists for it: a message box that takes messages. */
const conversationCase = () => {
  const session = fileURLToPath(new URL('./conversationSession.mjs', import.meta.url));
  return `if [ -f "$(dirname "$0")/${CONVERSATION_FLAG}" ]; then
      exec ${[process.execPath, session].map(shellQuote).join(' ')} "$2" "$("$0" agents)"
    fi`;
};

/** The folder beside the `claude` stub where it keeps the jobs it was dispatched, one `<id>.json` row each. */
export const STUB_JOBS_DIR = 'claude-jobs';

/** Who the stub's `auth login` signs a second account in as, whatever is typed as its code. */
export const STUB_SECOND_LOGIN = 'smoke-work@example.com';

/**
 * What the stub does in a config folder that isn't the fixture's own, as Claude
 * Code does in each: its jobs are kept in it, a project it hasn't been trusted
 * in is refused a `--bg` until its trust prompt (`claude` alone) is answered
 * with Enter, and nobody is signed in until `auth login` has run there. Its
 * own files are `stub-*`, but for `.claude.json`, which Dash reads trust from.
 */
const SECOND_HOME_FN = String.raw`second_home() {
  jobs="$home/stub-jobs"
  mkdir -p "$home"
  root=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null) && root=$(dirname "$root") || root=$(pwd -P)
  case "$1" in
    --bg)
      if ! grep -qxF "$root" "$home/stub-trusted" 2>/dev/null; then
        echo "Workspace not trusted. Run \`claude\` in $root once and accept the trust prompt." >&2
        exit 1
      fi
      # As Claude Code does for the project's memory, before any message.
      mkdir -p "$home/projects" ;;
    '')
      printf 'Do you trust the files in this folder?
%s

Press Enter to trust it.
' "$root"
      read -r _
      echo "$root" >> "$home/stub-trusted"
      trusted=''
      while read -r folder; do
        trusted="$trusted${'$'}{trusted:+,}$(json_string "$folder"):{\"hasTrustDialogAccepted\":true}"
      done < "$home/stub-trusted"
      printf '{"projects":{%s}}' "$trusted" > "$home/.claude.json"
      sleep 60
      exit 0 ;;
    auth)
      if [ "$2" = login ]; then
        printf 'Opening your browser to sign in…
Paste the code here if asked for one > '
        read -r _
        echo '${STUB_SECOND_LOGIN}' > "$home/stub-login"
        printf '
Login successful.
'
        exit 0
      fi
      if [ -f "$home/stub-login" ]; then
        printf '{"loggedIn":true,"authMethod":"claude.ai","loginExpiresAt":null,"configDirectory":"","email":"%s"}' "$(cat "$home/stub-login")"
        exit 0
      fi
      echo '{"loggedIn":false,"authMethod":"none","loginExpiresAt":null,"configDirectory":""}'
      exit 1 ;;
  esac
}`;

/** `$1` as a JSON string: control characters dropped, `\` and `"` escaped. */
const JSON_STRING_FN = String.raw`json_string() { printf '"%s"' "$(printf '%s' "$1" | tr -d '\000-\037' | sed 's/[\\"]/\\&/g')"; }`;

/**
 * A `claude` that answers what Dash asks of it: `--version`, `--bg` (a job
 * id in the `backgrounded · <id>` line, the job kept in STUB_JOBS_DIR, in the
 * session it resumes if any),
 * `agents --json` (the plan's jobs, its orchestrator's among them, idle, then
 * the dispatched ones, idle and running), `auth status` (each task's sign-in,
 * `authStatusCase`), `attach <job>` (a prompt that waits, or streams while
 * `plan.busyFile` exists, or a conversation beside CONVERSATION_FLAG), `rm <job>`
 * (forgets a dispatched one), and exit 0 for the rest. `stop` takes a dispatched
 * job's process away, `respawn` and `attach` give it one. In another config
 * folder it is another account (`SECOND_HOME_FN`).
 */
export function claudeStub(plan) {
  const seeded = [...plan.tasks, ...(plan.orchestrator ? [plan.orchestrator] : [])].map((task) => ({
    id: task.jobId,
    sessionId: task.sessionId,
    name: task.name,
    cwd: task.path,
    kind: 'background',
    // Claude Code always prints one (agentsRowSchema); 0 is what Dash reads for none.
    startedAt: 0,
    status: 'idle',
  }));
  const seededRows = JSON.stringify(seeded).slice(1, -1);
  return `#!/bin/bash
# Claude Code stub for a Dash fixture (scripts/instance/fixture.mjs).
jobs="$(dirname "$0")/${STUB_JOBS_DIR}"
seeded=${shellQuote(seededRows)}
${JSON_STRING_FN}
${SECOND_HOME_FN}
# Has a dispatched job's row end in $2: its process, or none. Its id is hex, so never a path.
set_pid() {
  case "$1" in '' | *[!0-9a-f]*) return ;; esac
  [ -f "$jobs/$1.json" ] || return
  sed -e 's/,"pid":1}$/}/' -e "s/}$/$2}/" "$jobs/$1.json" > "$jobs/$1.tmp" && mv "$jobs/$1.tmp" "$jobs/$1.json"
}
own=${shellQuote(plan.claudeConfig)}
home="\${CLAUDE_CONFIG_DIR:-$own}"
if [ "$home" != "$own" ]; then
  seeded=''
  second_home "$@"
fi
case "$1" in
  --version) echo '${STUB_CLAUDE_VERSION} (Claude Code)' ;;
  --bg)
    # Dash passes \`--bg --name <name>\` first (buildDispatchArgs).
    id=$(od -An -N4 -tx1 /dev/urandom | tr -d ' \\n')
    session=$(cat /proc/sys/kernel/random/uuid 2>/dev/null || uuidgen | tr 'A-F' 'a-f')
    # A resume goes on in its session, but for a copy, which gets one of its own.
    case " $* " in
      *' --fork-session '*) ;;
      *) previous=''
        for arg in "$@"; do
          if [ "$arg" = -- ]; then break; fi
          if [ "$previous" = --resume ]; then session=$arg; fi
          previous=$arg
        done ;;
    esac
    mkdir -p "$jobs"
    # With a pid, Dash reads the job as running, as a fresh one is (the seeded
    # ones have none: asleep). Dash never signals a listed pid but reads its
    # executable for the session's version, so it is 1, never a real Claude's.
    # Renamed into place: a listing never reads half a row.
    printf '{"id":"%s","sessionId":"%s","name":%s,"cwd":%s,"kind":"background","startedAt":%s000,"status":"idle","pid":%s}' \\
      "$id" "$session" "$(json_string "$3")" "$(json_string "$(pwd -P)")" "$(date +%s)" 1 > "$jobs/$id.tmp"
    mv "$jobs/$id.tmp" "$jobs/$id.json"
    echo "backgrounded · $id · $(printf '%s' "$3" | tr -d '\\000-\\037')" ;;
  agents)
    rows=$seeded
    for job in "$jobs"/*.json; do
      # A job removed between the glob and the read is left out, not a hole in the array.
      row=$(cat "$job" 2>/dev/null) && [ -n "$row" ] || continue
      rows="$rows\${rows:+,}$row"
    done
    echo "[$rows]" ;;
  auth)
    ${authStatusCase(plan.tasks)} ;;
  # A stopped job is listed without a process until something wakes it.
  stop) set_pid "$2" '' ;;
  respawn) set_pid "$2" ',"pid":1' ;;
  attach)
    set_pid "$2" ',"pid":1'
    ${conversationCase()}
    printf '\\e[?2004h\\e[2J\\e[H✻ Claude Code stub (%s)\\r\\n> ' "$2"
    ${attachLoop(plan.busyFile)} ;;
  rm)
    # Only a dispatched job's id: hex, so never a path.
    case "$2" in
      '' | *[!0-9a-f]*) ;;
      *) rm -f "$jobs/$2.json" ;;
    esac ;;
  *) exit 0 ;;
esac
`;
}

/** The file beside the `gh` stub that signs it in (smoke's connectForge.mjs). */
export const GH_SIGNED_IN_FLAG = 'signed-in';

/** The open issues the `gh` stub lists, as `gh issue view --json …,comments` words each. */
export const SMOKE_ISSUES = [
  {
    number: 3,
    title: 'Smoke issue',
    state: 'OPEN',
    body: 'The smoke issue body.',
    url: 'https://github.com/dash-smoke/smoke-2/issues/3',
    labels: [
      { name: 'bug', color: 'd73a4a' },
      { name: 'design', color: 'ffffff' },
    ],
    author: { login: 'smoke-author' },
    createdAt: '2026-12-01T09:00:00Z',
    assignees: [{ login: 'smoke' }],
    /** The PR in its Development section, as GraphQL words it. */
    linkedPr: {
      number: 7,
      url: 'https://github.com/dash-smoke/smoke-2/pull/7',
      state: 'OPEN',
      isDraft: false,
    },
    comments: [
      {
        id: 'IC_smoke',
        author: { login: 'smoke' },
        createdAt: '2026-12-01T10:00:00Z',
        body: 'A smoke comment.',
      },
    ],
  },
  {
    number: 5,
    title: 'Second smoke issue',
    state: 'OPEN',
    body: '',
    url: 'https://github.com/dash-smoke/smoke-2/issues/5',
    labels: [],
    author: { login: 'smoke' },
    createdAt: '2026-12-01T08:00:00Z',
    assignees: [],
    comments: [],
  },
];

/** `gh issue view <n>`'s answers, one case arm per issue. */
const issueViewCases = SMOKE_ISSUES.map(
  (issue) => `      ${issue.number}) echo ${shellQuote(JSON.stringify(issue))} ;;`,
).join('\n');

const profile = ({ login }) => `https://github.com/${login}`;

/** An issue as GitHub's GraphQL API answers Dash's issue detail query. */
const gqlIssue = ({ labels, author, assignees, comments, linkedPr: _, ...issue }) => ({
  data: {
    repository: {
      issue: {
        ...issue,
        labels: { nodes: labels },
        author: { ...author, url: profile(author) },
        assignees: { nodes: assignees.map((a) => ({ ...a, url: profile(a) })) },
        comments: {
          totalCount: comments.length,
          nodes: comments.map((c) => ({ ...c, isMinimized: false })),
        },
      },
    },
  },
});

/** Older open issues, which only the REST search lists: enough for a second page of the Issues view. */
export const SMOKE_BACKLOG = Array.from({ length: 25 }, (_, i) => {
  const number = 125 - i;
  return {
    number,
    title: `Backlog issue ${number}`,
    url: `https://github.com/dash-smoke/smoke-2/issues/${number}`,
    labels: [],
    author: { login: 'smoke' },
    createdAt: '2026-11-01T08:00:00Z',
    assignees: [],
  };
});

/** Page `n` of the issues as GitHub's REST search answers Dash's listing. */
const restPage = (n, all = [...SMOKE_ISSUES, ...SMOKE_BACKLOG]) => ({
  total_count: all.length,
  items: all.slice((n - 1) * 25, n * 25).map((issue) => ({
    number: issue.number,
    title: issue.title,
    html_url: issue.url,
    state: 'open',
    state_reason: null,
    created_at: issue.createdAt,
    labels: issue.labels,
    user: { ...issue.author, html_url: profile(issue.author) },
    assignees: issue.assignees.map((a) => ({ ...a, html_url: profile(a) })),
  })),
});

/** What the issues can be filtered by, as REST lists the repository's labels and assignees. */
const REPO_LABELS = [...SMOKE_ISSUES[0].labels, { name: 'good first issue', color: '7057ff' }];
const REPO_ASSIGNEES = [{ login: 'smoke' }, { login: 'smoke-author' }];

/** Every issue's linked PRs, as GraphQL answers Dash's query for them. */
const linkedPrs = {
  data: {
    repository: Object.fromEntries(
      SMOKE_ISSUES.map(({ number, linkedPr }) => [
        `i${number}`,
        { closedByPullRequestsReferences: { nodes: linkedPr ? [linkedPr] : [] } },
      ]),
    ),
  },
};

/** The issue detail query's answers by `number=<n>`, one case arm per issue. */
const issueQueryCases = SMOKE_ISSUES.map(
  (issue) => `          ${issue.number}) echo ${shellQuote(JSON.stringify(gqlIssue(issue)))} ;;`,
).join('\n');

/**
 * The GitHub CLI as Dash meets it. With no login (no `signed-in` file beside
 * it): `gh auth token` and `gh auth status` exit 1, and so does every read,
 * saying how to sign in. Signed in: `gh pr list` lists open PR #7 at the
 * checkout's HEAD, a GraphQL listing finds none, `gh repo view` names the
 * GitHub project's repository, `gh issue list` lists `SMOKE_ISSUES` and the
 * REST issue search those and `SMOKE_BACKLOG` in pages, whatever the search
 * but for two filters: the closed ones are none, those assigned to the login
 * the first alone. The repository has its labels and assignees, `gh issue view` and the GraphQL issue query read one of `SMOKE_ISSUES`, the
 * linked-PR query answers for them, and the rest exits 0.
 */
export const GH_STUB = `#!/bin/bash
# The GitHub CLI for a Dash fixture (scripts/instance/fixture.mjs).
if [ ! -f "$(dirname "$0")/${GH_SIGNED_IN_FLAG}" ]; then
  echo 'To get started with GitHub CLI, please run:  gh auth login' >&2
  exit 1
fi
case "$1 $2" in
  'pr list')
    printf '[{"number":7,"title":"Smoke PR","url":"https://github.com/dash-smoke/smoke-2/pull/7","state":"OPEN","headRefOid":"%s","statusCheckRollup":[]}]\\n' "$(git rev-parse HEAD 2>/dev/null)" ;;
  'api graphql')
    query=''
    number=''
    for arg in "$@"; do
      case "$arg" in
        query=*) query="$arg" ;;
        number=*) number="\${arg#number=}" ;;
      esac
    done
    case "$query" in
      *closedByPullRequestsReferences*)
        echo ${shellQuote(JSON.stringify(linkedPrs))} ;;
      *'issue(number:'*)
        case "$number" in
${issueQueryCases}
          *)
            echo "GraphQL: Could not resolve to an Issue with the number of $number. (repository.issue)" >&2
            exit 1 ;;
        esac ;;
      *) echo '{"data":{"viewer":{"login":"smoke"},"repository":{"pullRequests":{"nodes":[]}}}}' ;;
    esac ;;
  'repo view')
    echo 'https://github.com/dash-smoke/smoke-2' ;;
  'api -X')
    case "$4" in
      search/issues)
        case "$*" in
          *is:closed*) echo '{"total_count":0,"items":[]}' ;;
          *assignee:@me*) echo ${shellQuote(JSON.stringify(restPage(1, SMOKE_ISSUES.slice(0, 1))))} ;;
          *' page=2'*) echo ${shellQuote(JSON.stringify(restPage(2)))} ;;
          *) echo ${shellQuote(JSON.stringify(restPage(1)))} ;;
        esac ;;
      */labels) echo ${shellQuote(JSON.stringify(REPO_LABELS))} ;;
      */assignees) echo ${shellQuote(JSON.stringify(REPO_ASSIGNEES))} ;;
    esac ;;
  'issue list')
    echo ${shellQuote(JSON.stringify(SMOKE_ISSUES))} ;;
  'issue view')
    case "$3" in
${issueViewCases}
      *)
        echo "GraphQL: Could not resolve to an issue or pull request with the number of $3. (repository.issue)" >&2
        exit 1 ;;
    esac ;;
  *) exit 0 ;;
esac
`;

/** The file beside the `az` stub that signs it in (smoke's connectForge.mjs). */
export const AZ_SIGNED_IN_FLAG = 'az-signed-in';

/**
 * The Azure CLI as Dash meets it. With no login (no `az-signed-in` file
 * beside it): every command exits 1, saying how to sign in. Signed in:
 * `account get-access-token` prints the token the stand-in Azure DevOps
 * takes (smoke's fakeAdo.mjs), an hour from expiry.
 */
export const AZ_STUB = `#!/bin/bash
# The Azure CLI for a Dash fixture (scripts/instance/fixture.mjs).
if [ ! -f "$(dirname "$0")/${AZ_SIGNED_IN_FLAG}" ]; then
  echo "ERROR: Please run 'az login' to setup account." >&2
  exit 1
fi
case "$1 $2" in
  'account get-access-token')
    printf '{"accessToken":"${FAKE_ADO_TOKEN}","expires_on":%s,"tokenType":"Bearer"}\\n' "$(( $(date +%s) + 3600 ))" ;;
  *) exit 0 ;;
esac
`;

/**
 * Create `dir`, or refuse it unless empty, and return its real path: the
 * paths Dash will see (macOS's /tmp is /private/tmp).
 */
export function emptyFixtureFolder(dir) {
  if (process.platform === 'win32') {
    throw new Error('fixture: macOS and Linux only (the Claude Code stub is bash)');
  }
  if (existsSync(dir) && readdirSync(dir).length > 0) {
    throw new Error(`${dir} is not empty: a fixture starts from an empty folder`);
  }
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir);
}

/** Write the plan's `claude` stub, and the `gh` and `az` stubs in its CLI folder. */
export function writeStubs(plan) {
  writeFileSync(plan.claudeBin, claudeStub(plan));
  chmodSync(plan.claudeBin, 0o755);
  mkdirSync(plan.cliDir, { recursive: true });
  for (const [name, stub] of [
    ['gh', GH_STUB],
    ['az', AZ_STUB],
  ]) {
    writeFileSync(join(plan.cliDir, name), stub);
    chmodSync(join(plan.cliDir, name), 0o755);
  }
}

/** The plan's database, made by compiled main's DatabaseService (seedDb.cjs). */
export function seedDatabase(plan) {
  buildMain();
  // seedDb runs as Electron's main process, for its `app`.
  execFileSync(electronBin(), [join(ROOT, 'scripts/instance/seedDb.cjs'), JSON.stringify(plan)], {
    cwd: ROOT,
    env: withoutCaller(process.env),
    stdio: 'inherit',
  });
}
