import { caught } from '@shared/caught';
import { trim } from '@shared/trimChars';
import * as fs from 'fs';
import * as path from 'path';

export interface PortGuess {
  /** Display name we'd put in the ports panel — also the proposed JSON `label`. */
  label: string;
  /** Suggested env var name, screaming snake case. */
  envVar: string;
  /** Default port we think the service binds to today; the allocator hashes from here. */
  defaultPort: number;
}

export interface HeuristicResult {
  needsPorts: boolean;
  /** What triggered the result, e.g. "vite (package.json)", shown on the
   *  onboarding screen so the user can sanity-check it. */
  signals: string[];
  guesses: PortGuess[];
}

// A framework marker is enough to offer onboarding, but its default port isn't
// a guess worth making (Dash itself runs Vite on :3000): the agent reads the
// real port during setup.
const NODE_FRONTEND_FRAMEWORKS = [
  'vite',
  'next',
  'nuxt',
  'astro',
  '@remix-run/dev',
  'react-scripts',
  '@sveltejs/kit',
  'webpack-dev-server',
  'parcel',
] as const;

const PYTHON_BACKEND_FRAMEWORKS = [
  'fastapi',
  'uvicorn',
  'starlette',
  'django',
  'flask',
  'sanic',
  'aiohttp',
] as const;

// Compose keeps dev `ports:` in an override file beside the base one; both are
// scanned and merged (override wins), or the canonical layout shows no ports.
const COMPOSE_FILES = [
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
  'docker-compose.override.yml',
  'docker-compose.override.yaml',
  'compose.override.yml',
  'compose.override.yaml',
  'docker-compose.dev.yml',
  'docker-compose.dev.yaml',
  'docker-compose.debug.yml',
  'docker-compose.debug.yaml',
  'docker-compose.local.yml',
  'docker-compose.local.yaml',
];

const ENV_VAR_PATTERN = /^[A-Z_][A-Z0-9_]*$/;

function safeRead(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    // Cap reads so a bogus 50MB file in the project root can't stall the scan.
    if (stat.size > 512 * 1024) return null;
    return fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    caught('portsHeuristic.read', err);
    return null;
  }
}

function detectComposeServices(content: string): Array<{ service: string; port: number }> {
  // An indent-aware scan, not a YAML parser: the services under `services:` and
  // the first `NNNN:NNNN` or `NNNN` of each one's `ports:` block.
  const lines = content.split(/\r?\n/);
  const results: Array<{ service: string; port: number }> = [];

  let inServices = false;
  let servicesIndent = -1;
  let currentService: string | null = null;
  let currentServiceIndent = -1;
  let inPortsBlock = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\t/g, '  ');
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const indent = line.match(/^ */)?.[0].length ?? 0;

    if (!inServices) {
      if (/^services\s*:/.test(trimmed)) {
        inServices = true;
        servicesIndent = indent;
      }
      continue;
    }

    if (indent <= servicesIndent && trimmed.length > 0) {
      // Left the services block entirely.
      inServices = false;
      currentService = null;
      inPortsBlock = false;
      continue;
    }

    if (currentService === null || indent <= currentServiceIndent) {
      const match = trimmed.match(/^([A-Za-z0-9_.-]+)\s*:\s*$/);
      if (match) {
        currentService = match[1]!;
        currentServiceIndent = indent;
        inPortsBlock = false;
      }
      continue;
    }

    if (/^ports\s*:/.test(trimmed)) {
      inPortsBlock = true;
      continue;
    }

    // Anything else at the service's own keys level closes the ports block.
    if (indent <= currentServiceIndent + 2 && !trimmed.startsWith('-')) {
      inPortsBlock = false;
    }

    if (inPortsBlock && trimmed.startsWith('-') && currentService) {
      const portMatch = trimmed.match(/(\d{2,5})(?::\d{2,5})?(?:\/(?:tcp|udp))?["']?\s*$/);
      if (portMatch) {
        const port = parseInt(portMatch[1]!, 10);
        if (port >= 1024 && port <= 65535) {
          results.push({ service: currentService, port });
          // One port per service: a second is usually the same service on
          // another protocol and would clutter the onboarding card.
          inPortsBlock = false;
        }
      }
    }
  }
  return results;
}

function detectDockerfileExpose(content: string): number[] {
  const ports: number[] = [];
  for (const match of content.matchAll(/^[^\S\n\r\u2028\u2029]*EXPOSE\s+([^\n#]+)/gim)) {
    for (const token of match[1]!.split(/\s+/)) {
      const portStr = token.split('/')[0]!;
      const port = parseInt(portStr, 10);
      if (Number.isInteger(port) && port >= 1024 && port <= 65535) ports.push(port);
    }
  }
  return ports;
}

function detectNodeFramework(packageJson: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(packageJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const pkg = parsed as Record<string, unknown>;
  const deps = {
    ...(pkg.dependencies as Record<string, unknown> | undefined),
    ...(pkg.devDependencies as Record<string, unknown> | undefined),
  };
  for (const name of NODE_FRONTEND_FRAMEWORKS) {
    if (deps[name]) return name;
  }
  return null;
}

function detectPythonFramework(content: string): string | null {
  const lower = content.toLowerCase();
  for (const name of PYTHON_BACKEND_FRAMEWORKS) {
    // Word boundary so "django-extensions" still matches but "fastapilike"
    // doesn't trip "fastapi".
    const re = new RegExp(`(^|[^a-z0-9_-])${name}([^a-z0-9_-]|$)`);
    if (re.test(lower)) return name;
  }
  return null;
}

function uniqueGuesses(guesses: PortGuess[]): PortGuess[] {
  const byEnvVar = new Map<string, PortGuess>();
  for (const g of guesses) {
    if (!ENV_VAR_PATTERN.test(g.envVar)) continue;
    if (!byEnvVar.has(g.envVar)) byEnvVar.set(g.envVar, g);
  }
  return Array.from(byEnvVar.values());
}

function envVarFromService(service: string): string {
  const cleaned = service.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
  const stripped = trim(cleaned, '_');
  const safe = stripped.length === 0 ? 'SERVICE' : stripped;
  const leading = /^[A-Z_]/.test(safe) ? safe : `_${safe}`;
  return `${leading}_PORT`;
}

function titleCase(service: string): string {
  return service
    .split(/[-_.]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

/** Scan a project root (or worktree) for signs it needs per-worktree ports; pure file reads. */
export function detectPortsNeed(projectPath: string): HeuristicResult {
  const signals: string[] = [];
  const guesses: PortGuess[] = [];

  // Override wins per service, as `docker compose up` resolves it.
  const composeServices = new Map<string, number>();
  const composeFilesSeen: string[] = [];
  for (const file of COMPOSE_FILES) {
    const content = safeRead(path.join(projectPath, file));
    if (!content) continue;
    composeFilesSeen.push(file);
    for (const { service, port } of detectComposeServices(content)) {
      composeServices.set(service, port);
    }
  }
  if (composeFilesSeen.length > 0) {
    if (composeServices.size === 0) {
      signals.push(`${composeFilesSeen.join(', ')} (no published ports)`);
    } else {
      signals.push(
        `${composeFilesSeen.join(' + ')}: ${Array.from(composeServices.keys()).join(', ')}`,
      );
      for (const [service, port] of composeServices) {
        guesses.push({
          label: titleCase(service),
          envVar: envVarFromService(service),
          defaultPort: port,
        });
      }
    }
  }

  // A bespoke per-worktree port allocator (a dev.sh hashing the worktree name
  // into OFFSET env vars) becomes a signal; the slash command tells the agent
  // to remove its port-hashing block and keep the rest.
  const BESPOKE_SCRIPT_FILES = ['dev.sh', 'start.sh', 'run.sh', 'scripts/dev.sh', 'bin/dev'];
  // Both ingredients, each matched on its own: their order varies
  // (`WORKTREE_NAME | cksum` vs `cksum <<< $worktree`), and either alone is
  // noise (`basename` or `md5sum` on assets).
  const HASH_TOOLS = /\b(cksum|md5sum|shasum|sha1sum|sha256sum)\b/;
  const WORKTREE_REFS = /\b(worktree|basename|\$PWD)\b/i;
  const OFFSET_PATTERN = /\b(PORT_OFFSET|HASH_OFFSET|WORKTREE_OFFSET)\b/;
  for (const file of BESPOKE_SCRIPT_FILES) {
    const content = safeRead(path.join(projectPath, file));
    if (!content) continue;
    const hasHashAndWorktree = HASH_TOOLS.test(content) && WORKTREE_REFS.test(content);
    if (hasHashAndWorktree || OFFSET_PATTERN.test(content)) {
      signals.push(`existing bespoke port allocator in ${file}`);
      break;
    }
  }

  const dockerfile = safeRead(path.join(projectPath, 'Dockerfile'));
  if (dockerfile) {
    const exposed = detectDockerfileExpose(dockerfile);
    if (exposed.length > 0) {
      signals.push(`Dockerfile EXPOSE ${exposed.join(', ')}`);
      // EXPOSE alone can't name a service; the agent names it during setup.
    } else {
      signals.push('Dockerfile (no EXPOSE)');
    }
  }

  const pkg = safeRead(path.join(projectPath, 'package.json'));
  if (pkg) {
    const framework = detectNodeFramework(pkg);
    if (framework) signals.push(`${framework} (package.json)`);
  }

  for (const file of ['pyproject.toml', 'requirements.txt', 'Pipfile']) {
    const content = safeRead(path.join(projectPath, file));
    if (!content) continue;
    const framework = detectPythonFramework(content);
    if (framework) {
      signals.push(`${framework} (${file})`);
      break;
    }
  }

  const needsPorts = signals.length > 0;
  return {
    needsPorts,
    signals,
    guesses: uniqueGuesses(guesses),
  };
}
