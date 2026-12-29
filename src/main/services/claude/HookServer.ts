import * as http from 'http';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EventEmitter } from 'events';
import { app } from 'electron';
import { isAppFocused, mainWindow, notifyDesktop } from '@main/utils/appWindow';
import { sendTo } from '@main/utils/broadcast';
import { contextUsageService } from './ContextUsageService';
import { tokenStatsService } from './TokenStatsService';
import {
  hookAgentId,
  hookTurnId,
  isSelfStartedPrompt,
  isSubagentHook,
  reportedAgentIds,
  LIMIT_OVER_NOTIFICATIONS,
  NOTIFICATION_WAIT_KINDS,
  runningSubagentIds,
  sessionPermissionMode,
  stopFailureError,
  stopFailureText,
  subagentId,
  WAIT_NOTIFICATIONS,
  type WaitKind,
  notifiedServer,
} from './hookPayload';
import { toastRenderer } from '@main/utils/toast';
import { scratchpadWatcher } from './ScratchpadWatcher';
import {
  NO_HOOK_PORTS,
  type HookElicitation,
  type HookPorts,
  type HookToolCall,
} from './hookPorts';
import { answersReported, interruptsReported, type DashHookEndpoint } from './hookEndpoints';
import type { ClaudeHome } from './claudePaths';
import { homeOf } from './homes';
import { checkShape } from '@main/claudeContract/check';
import { claudeVersionFor, noteTaskClaudeVersion } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { checkHookPayload, type NotificationType } from '@main/claudeContract/hookSchemas';
import { statusLineSchema } from '@main/claudeContract/statusLineSchema';
import { databaseService } from '@main/db';
import type { UsageLimitHit } from '@shared/rateLimits';
import { caught } from '@shared/caught';

/** What `hookEvents` carries, by event name. */
export interface HookEventMap {
  'wait-opened': [{ ptyId: string; kind: WaitKind }];
  /** Any agent's PreToolUse. */
  'tool-called': [{ ptyId: string }];
  'subagent-started': [{ ptyId: string }];
}

/**
 * Hook events for other main services (activityTelemetry), each fired before
 * ActivityMonitor hears the same hook, so a listener knows the cause before
 * the state changes.
 */
export const hookEvents = new EventEmitter<HookEventMap>();

const noteWait = (ptyId: string, kind: WaitKind) => hookEvents.emit('wait-opened', { ptyId, kind });

/**
 * The session's inbox from a hook's `X-Dash-Messaging-*` headers
 * (taskHooks inboxHeaders), with the transcript the payload names;
 * null when the session sent none. The token is never logged.
 */
export function inboxFromHeaders(
  headers: http.IncomingHttpHeaders,
  payload: Record<string, unknown>,
  home: ClaudeHome,
): { socket: string; token: string; transcriptPath: string | null } | null {
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v.trim() : '');
  const socket = one(headers['x-dash-messaging-socket']);
  const token = one(headers['x-dash-messaging-token']);
  if (!socket || !token || !path.isAbsolute(socket)) return null;
  // Only a transcript under its home's own projects folder is read back later.
  const projects = home.projectsDir() + path.sep;
  const t = payload.transcript_path;
  const transcriptPath =
    typeof t === 'string' && t.endsWith('.jsonl') && path.resolve(t).startsWith(projects)
      ? path.resolve(t)
      : null;
  return { socket, token, transcriptPath };
}

/**
 * The largest hook body Dash reads, a PostToolBatch's aside. Claude Code bounds
 * a Bash or Read result, but a Write's PreToolUse and PostToolUse carry the
 * whole file it writes, JSON-escaped. A post over this is refused and its route
 * never runs, so its tool looks running until the task's next hook; this keeps
 * that to files no one writes. Parsing this much on loopback takes
 * milliseconds, far inside the hook's 2 s curl.
 */
const MAX_HOOK_BODY_BYTES = 8 * 1024 * 1024;

/**
 * The largest PostToolBatch body Dash reads. It carries every call's input and
 * result as the model gets them, images in base64, so a batch of image Reads
 * passes the limit above; refused, a prompt denied in that batch keeps its task
 * waiting until the supervisor listing corrects it. That listing is why the
 * limit isn't higher: Dash needs only the envelope, and reading a body costs
 * several times its size in memory and holds main while it parses, about 0.1 s
 * at this size.
 */
const MAX_BATCH_BODY_BYTES = 32 * 1024 * 1024;

/** The largest body Dash reads for an endpoint. */
function maxBodyBytes(endpoint: DashHookEndpoint): number {
  return endpoint === 'tool-batch' ? MAX_BATCH_BODY_BYTES : MAX_HOOK_BODY_BYTES;
}

/**
 * How long a hook's request may take to arrive, headers and body. Hook posts
 * give up after 2 s, and a request held open past that is no hook's; it bounds
 * only the request, never how long an answer takes.
 */
const HOOK_REQUEST_TIMEOUT_MS = 5_000;

/** A tool hook's call: its name, input object and the subagent it runs in. */
function toolCallOf(payload: Record<string, unknown>): HookToolCall {
  const agentId = hookAgentId(payload);
  const mcpServer = mcpServerOf(payload);
  return {
    toolName: typeof payload.tool_name === 'string' ? payload.tool_name : 'unknown',
    toolInput:
      payload.tool_input && typeof payload.tool_input === 'object'
        ? (payload.tool_input as Record<string, unknown>)
        : undefined,
    ...(agentId ? { agentId } : {}),
    ...(mcpServer ? { mcpServer } : {}),
  };
}

/** The MCP server a tool hook's call goes to (`mcp_server.name`), if any. */
function mcpServerOf(payload: Record<string, unknown>): string | undefined {
  const server = payload.mcp_server;
  if (!server || typeof server !== 'object') return undefined;
  const name = (server as Record<string, unknown>).name;
  return typeof name === 'string' ? name : undefined;
}

/** An elicitation hook's ask: the MCP server it comes from and the subagent it runs in. */
function elicitationOf(payload: Record<string, unknown>): HookElicitation {
  const agentId = hookAgentId(payload);
  return {
    server: typeof payload.mcp_server_name === 'string' ? payload.mcp_server_name : '',
    ...(agentId ? { agentId } : {}),
  };
}

/**
 * The file hook commands read the port from: it changes every launch while
 * sessions live on under the supervisor, which freezes the dispatch-time env,
 * so it can't travel in the environment. With Dash closed, hooks no-op.
 */
export function getHookPortFilePath(): string {
  try {
    return path.join(app.getPath('userData'), 'hook-port');
  } catch {
    // No `app` (unit tests) — keep the shape, point at a harmless location.
    return path.join(os.tmpdir(), 'dash-hook-port');
  }
}

/**
 * Check a hook or statusLine body against Claude Code's contract and report
 * any drift (claudeContract/). After the response path, on the next turn of
 * the event loop, and never throwing: it only watches.
 */
function observeContract(url: string | undefined, payload: Record<string, unknown>): void {
  setImmediate(() => {
    try {
      const { pathname, searchParams } = new URL(url ?? '', 'http://127.0.0.1');
      const ptyId = searchParams.get('ptyId') ?? undefined;
      if (pathname === '/hook/context') {
        reportFindings(
          'statusline',
          checkShape(statusLineSchema, payload),
          claudeVersionFor(ptyId),
        );
        return;
      }
      const { source, findings } = checkHookPayload(payload, pathname);
      reportFindings(source, findings, claudeVersionFor(ptyId));
    } catch (err) {
      caught('hookServer.contract', err, 'contract check failed');
    }
  });
}

/** A hook's post, as its route reads it. */
interface HookCall {
  ptyId: string;
  payload: Record<string, unknown>;
  headers: http.IncomingHttpHeaders;
  query: URLSearchParams;
}

const HOOK_PATH = '/hook/';
const LIVE_PATH = '/mod/live';

class HookServerImpl {
  private server: http.Server | null = null;
  private _port: number = 0;
  private _desktopNotificationEnabled = false;
  private ports: HookPorts = NO_HOOK_PORTS;

  get port(): number {
    return this._port;
  }

  setDesktopNotification(opts: { enabled: boolean }): void {
    this._desktopNotificationEnabled = opts.enabled;
  }

  /** Tell the packages above a tool call finished, with what it printed
   *  (`output`). Theirs to fail, at once or later: it must never cost the
   *  activity update that follows. */
  private noteToolEnd(ptyId: string, payload: Record<string, unknown>, output: unknown): void {
    const name = typeof payload.tool_name === 'string' ? payload.tool_name : '';
    const call = { name, input: payload.tool_input, response: output };
    // The executor runs now and turns a throw into the rejection caught here.
    new Promise<void>((resolve) => resolve(this.ports.noteToolEnd(ptyId, call))).catch(
      (err: unknown) => caught('hookServer.noteToolEnd', err, 'noteToolEnd failed'),
    );
  }

  /**
   * A call ended, done or failed: an AskUserQuestion's end is its answer,
   * unless an interrupt failed it, which ends the turn rather than answers.
   */
  private endTool(ptyId: string, payload: Record<string, unknown>): void {
    const call = toolCallOf(payload);
    if (call.toolName !== 'AskUserQuestion') this.ports.activity.setToolEnd(ptyId, call);
    else if (payload.is_interrupt !== true) this.ports.activity.answerQuestion(ptyId, call);
  }

  /** The session and usage packages the hooks report to, and which posts are theirs (main.ts, before start). */
  connect(ports: HookPorts): void {
    this.ports = ports;
  }

  /**
   * What each endpoint does with its post. Keyed by the endpoints the task's
   * hooks are written to post to, so the compiler fails on one listed and
   * unhandled, or handled and never posted. What one returns is the hook's
   * output, which only a hook written with `answers` (taskHooks) prints.
   */
  private readonly routes: Record<DashHookEndpoint, (call: HookCall) => object | void> = {
    stop: ({ ptyId, payload }) => {
      // Background subagents still running keep the task working;
      // "finished" waits for the last of them.
      const over = this.ports.activity.endTurn(
        ptyId,
        runningSubagentIds(payload),
        hookTurnId(payload),
      );
      // A turn got through: its account isn't at its limit.
      this.ports.usage.noteLimitOver(ptyId);
      if (over) this.showDesktopNotification(ptyId);
      // A turn just ended, so the transcript has new usage to total.
      void tokenStatsService.recomputeForTask(ptyId);
    },
    busy: ({ ptyId, payload, headers }) => {
      const inbox = inboxFromHeaders(headers, payload, homeOf(ptyId));
      if (inbox) this.ports.setTaskInbox(ptyId, inbox);
      this.ports.activity.setBusy(ptyId, {
        selfStarted: isSelfStartedPrompt(payload),
        turn: hookTurnId(payload),
        reported: reportedAgentIds(payload),
      });
      // `--name` names a session only as it is dispatched: this brings a later
      // rename of the task to it, and through it to Remote Control.
      const name = this.findTask(ptyId)?.name;
      if (!name || name === payload.session_title) return;
      return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', sessionTitle: name } };
    },
    notification: ({ ptyId, payload }) => {
      const notificationType =
        typeof payload.notification_type === 'string' ? payload.notification_type : '';
      const message = typeof payload.message === 'string' ? payload.message : undefined;
      const effect = WAIT_NOTIFICATIONS[notificationType as NotificationType];
      if (notificationType.startsWith('quota_')) this.logLimitEvent(ptyId, payload);
      // Before the task's own effect: clearing puts the limit's red tasks back.
      if (LIMIT_OVER_NOTIFICATIONS.has(notificationType as NotificationType)) {
        this.ports.usage.noteLimitOver(ptyId);
      }
      // These notifications come ~6 s into a wait, and only when the user
      // seems away: the state may already be set by the instant
      // PermissionRequest/Elicitation hooks, so they mostly alert.
      if (effect === 'needs') {
        const kind = NOTIFICATION_WAIT_KINDS[notificationType as NotificationType];
        if (kind) noteWait(ptyId, kind);
        this.ports.activity.setWaitingForPermission(ptyId);
        const taskName = this.getTaskName(ptyId);
        this.showDesktopNotification(
          ptyId,
          message ? `${taskName}: ${message}` : `${taskName} needs you`,
        );
      } else if (effect === 'answered') {
        this.ports.activity.resumeFromWait(ptyId, notifiedServer(message));
      } else if (effect === 'idle') {
        this.ports.activity.setIdle(ptyId);
        this.showDesktopNotification(ptyId);
      } else if (effect === 'resumed') {
        // Claude Code continues the turn itself; no UserPromptSubmit says so.
        this.ports.activity.setBusy(ptyId, { selfStarted: true });
      }
    },
    // A permission prompt opened. The desktop alert waits for the
    // permission_prompt notification: Claude Code sends it only once the user
    // seems away.
    'permission-request': ({ ptyId, payload, query }) => {
      noteWait(ptyId, 'permission');
      // The call it asks about: the control API names it, and its end answers it.
      this.ports.activity.openPermissionPrompt(ptyId, toolCallOf(payload), {
        answersReported: answersReported(query),
        interruptsReported: interruptsReported(query),
      });
    },
    // An MCP server asks the user for input.
    elicitation: ({ ptyId, payload, query }) => {
      noteWait(ptyId, 'elicitation');
      this.ports.activity.openElicitation(ptyId, elicitationOf(payload), {
        answersReported: answersReported(query),
      });
    },
    'elicitation-result': ({ ptyId, payload }) =>
      this.ports.activity.answerElicitation(ptyId, elicitationOf(payload)),
    // The statusLine (context usage): a command hook, as http isn't supported there.
    context: ({ ptyId, payload }) => {
      const line = contextUsageService.updateFromStatusLine(ptyId, payload);
      if (line && typeof payload.session_id === 'string') {
        void this.ports.usage.noteLimits(
          ptyId,
          payload.session_id,
          line.rateLimits ?? {},
          line.cost?.totalApiDurationMs ?? 0,
        );
      }
      scratchpadWatcher.note(ptyId, payload);
      // The one payload that names the session's Claude Code version.
      if (typeof payload.version === 'string') noteTaskClaudeVersion(ptyId, payload.version);
    },
    'tool-start': ({ ptyId, payload }) => {
      const { toolName, toolInput } = toolCallOf(payload);
      hookEvents.emit('tool-called', { ptyId });
      // AskUserQuestion is "user attention required", not "Claude is
      // working" — mirror the Notification(permission_prompt) path.
      if (toolName === 'AskUserQuestion') {
        noteWait(ptyId, 'question');
        this.ports.activity.setWaitingForPermission(ptyId, { toolName, toolInput });
        const taskName = this.getTaskName(ptyId);
        this.showDesktopNotification(ptyId, `${taskName} is asking a question`);
      } else if (isSubagentHook(payload)) {
        this.ports.activity.noteSubagentHook(ptyId);
      } else {
        this.ports.activity.setToolStart(ptyId, toolName, toolInput);
      }
    },
    'tool-end': ({ ptyId, payload }) => {
      this.noteToolEnd(ptyId, payload, payload.tool_response);
      this.endTool(ptyId, payload);
    },
    // A failure has no tool_response: a shell command's output is in
    // `error`, after its `Exit code N` line (a PR opened before a later
    // command of the chain failed).
    'tool-failure': ({ ptyId, payload }) => {
      this.noteToolEnd(ptyId, payload, payload.error);
      this.endTool(ptyId, payload);
    },
    'tool-batch': ({ ptyId, payload }) =>
      this.ports.activity.endToolBatch(ptyId, hookAgentId(payload)),
    interrupt: ({ ptyId, payload }) => {
      if (isSubagentHook(payload)) this.ports.activity.noteSubagentHook(ptyId);
      // `user` also stands for a request that doesn't say who sent it.
      else {
        this.ports.activity.interruptTurn(ptyId, {
          byUser: payload.source === 'user',
          denied: payload.reason === 'permission_denied',
          turn: hookTurnId(payload),
        });
      }
    },
    'stop-failure': ({ ptyId, payload }) => {
      this.logLimitEvent(ptyId, payload);
      const error = stopFailureError(payload);
      console.info(`[HookServer] StopFailure for ptyId=${ptyId} type=${error.type}`);
      this.ports.activity.setError(ptyId, error);
      // The limit is the account's: one notice per hit, not one per task.
      if (error.type === 'rate_limit') {
        void this.ports.usage.noteRateLimited(ptyId, stopFailureText(payload)).then((news) => {
          if (news) this.notifyLimit(ptyId, news);
        });
      }
    },
    'subagent-start': ({ ptyId, payload }) => {
      const agentId = subagentId(payload);
      hookEvents.emit('subagent-started', { ptyId });
      if (agentId) this.ports.activity.subagentStart(ptyId, agentId);
    },
    'subagent-stop': ({ ptyId, payload }) => {
      const agentId = subagentId(payload);
      if (agentId) this.ports.activity.subagentStop(ptyId, agentId, runningSubagentIds(payload));
    },
    'compact-start': ({ ptyId, payload }) => {
      if (!isSubagentHook(payload)) this.ports.activity.setCompacting(ptyId, true);
    },
    'compact-end': ({ ptyId, payload }) => {
      if (!isSubagentHook(payload)) this.ports.activity.setCompacting(ptyId, false);
    },
    'session-end': ({ ptyId }) => {
      this.ports.activity.setIdle(ptyId);
      void tokenStatsService.recomputeForTask(ptyId);
    },
    // SessionStart, every source: only reports the session's inbox
    // (taskInbox.ts); activity is left alone.
    inbox: ({ ptyId, payload, headers }) => {
      const inbox = inboxFromHeaders(headers, payload, homeOf(ptyId));
      if (inbox) this.ports.setTaskInbox(ptyId, inbox);
      // The first payload of a session to name its scratchpad, and its id
      // (each SessionStart, a /clear's new session too).
      scratchpadWatcher.note(ptyId, payload);
    },
    // Only `clear` and `compact` register this: the session reset, so the
    // main turn ends. Background subagents survive both.
    'session-start': ({ ptyId }) => void this.ports.activity.endTurn(ptyId),
  };

  /**
   * A desktop notification about a task, as "finished" is: only with the
   * notification setting on and Dash behind; a click opens the task.
   */
  showDesktopNotification(ptyId: string, body?: string): void {
    if (!this._desktopNotificationEnabled || isAppFocused()) return;
    notifyDesktop({
      title: 'Dash',
      body: body ?? `${this.getTaskName(ptyId)} finished`,
      onClick: () => {
        const win = mainWindow();
        if (win) {
          sendTo(win, 'app:focusTask', {
            taskId: ptyId,
            projectId: this.findTask(ptyId)?.projectId,
          });
        }
      },
    });
  }

  private findTask(ptyId: string): { name: string; projectId: string } | undefined {
    try {
      return databaseService.getTask(ptyId);
    } catch (err) {
      caught('hookServer.findTask', err, 'task lookup failed');
      return undefined;
    }
  }

  private getTaskName(ptyId: string): string {
    return this.findTask(ptyId)?.name || 'A task';
  }

  /** The task's account hit a usage limit: a toast when Dash has focus, else a desktop notification. */
  private notifyLimit(
    ptyId: string,
    { hit, account }: { hit: UsageLimitHit; account: string | undefined },
  ): void {
    // The renderer's locale, so the toast's clock reads as the usage ring's.
    const { title, body } = this.ports.usage.limitNotice(hit, Date.now(), {
      locale: app.getLocale(),
      account,
    });
    if (isAppFocused()) {
      toastRenderer({
        kind: 'warning',
        title,
        description: body,
        key: `usage-limit:${homeOf(ptyId).id}`,
      });
    } else {
      this.showDesktopNotification(ptyId, `${title}. ${body}`);
    }
  }

  /** Keep a StopFailure or quota Notification as evidence (limitEventLog). */
  private logLimitEvent(ptyId: string, payload: Record<string, unknown>): void {
    this.ports.usage.logLimitEvent({
      event: typeof payload.hook_event_name === 'string' ? payload.hook_event_name : 'unknown',
      payload,
      claudeVersion: claudeVersionFor(ptyId),
      rateLimits: contextUsageService.getAllStatusLine()[ptyId]?.rateLimits,
    });
  }

  /**
   * Read a hook's body and record the session it names as `ptyId`'s: every hook
   * and statusLine passes here, so no endpoint can miss one.
   */
  private readHookBody(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    ptyId: string,
    maxBytes: number,
    callback: (data: Record<string, unknown>) => void,
  ): void {
    this.readJsonBody(req, res, maxBytes, (payload) => {
      observeContract(req.url, payload);
      // Every payload names the session's permission mode: keep the task's current one.
      const mode = sessionPermissionMode(payload);
      if (mode) this.ports.activity.notePermissionMode(ptyId, mode);
      this.ports.noteHookSession(ptyId, payload);
      callback(payload);
    });
  }

  /** Read and parse a JSON body of at most `maxBytes`. */
  private readJsonBody(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    maxBytes: number,
    callback: (data: Record<string, unknown>) => void,
  ): void {
    const chunks: Buffer[] = [];
    let size = 0;
    // Refused without reading the rest: no hook uses a refusal's text, so
    // draining would only keep a stranger's post open.
    const refuseTooLarge = () => {
      res.writeHead(413, { Connection: 'close' });
      res.end('payload too large', () => req.destroy());
    };
    if (Number(req.headers['content-length']) > maxBytes) {
      refuseTooLarge();
      return;
    }
    req.on('data', (chunk: Buffer) => {
      if (res.headersSent) return;
      size += chunk.length;
      if (size > maxBytes) refuseTooLarge();
      else chunks.push(chunk);
    });
    req.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(400);
        res.end();
      }
    });
    req.on('end', () => {
      if (res.headersSent) return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch (err) {
        caught('hookServer.body', err, 'failed to parse the JSON body');
        res.writeHead(400);
        res.end('bad request');
        return;
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        res.writeHead(400);
        res.end('expected JSON object');
        return;
      }
      try {
        callback(parsed);
      } catch (err) {
        caught('hookServer.callback', err, 'the hook was not handled');
        res.writeHead(500);
        res.end();
      }
    });
  }

  async start(): Promise<number> {
    if (this.server) return this._port;

    return new Promise((resolve, reject) => {
      const timeouts = {
        requestTimeout: HOOK_REQUEST_TIMEOUT_MS,
        headersTimeout: HOOK_REQUEST_TIMEOUT_MS,
        // Node checks the two timeouts only this often (30 s by default).
        connectionsCheckingInterval: 1_000,
      };
      this.server = http.createServer(timeouts, (req, res) => {
        try {
          this.handle(req, res);
        } catch (err) {
          caught('hookServer.request', err, 'the request was not handled');
          if (!res.headersSent) {
            res.writeHead(500);
            res.end();
          }
        }
      });

      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server!.address();
        if (addr && typeof addr === 'object') {
          this._port = addr.port;
          this.writePortFile(this._port);
          console.info(`[HookServer] Listening on 127.0.0.1:${this._port}`);
          resolve(this._port);
        } else {
          reject(new Error('Failed to get hook server address'));
        }
      });

      this.server.on('error', reject);
    });
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (req.method !== 'POST') {
      res.writeHead(405);
      res.end();
      return;
    }
    const url = new URL(req.url || '', `http://127.0.0.1:${this._port}`);
    const ptyId = url.searchParams.get('ptyId');
    if (!ptyId) {
      res.writeHead(400);
      res.end('missing ptyId');
      return;
    }
    if (url.pathname === LIVE_PATH) return this.handleLive(req, res, ptyId);
    const name = url.pathname.startsWith(HOOK_PATH) ? url.pathname.slice(HOOK_PATH.length) : '';
    if (
      !this.ports.isHookTarget(ptyId) ||
      !Object.prototype.hasOwnProperty.call(this.routes, name)
    ) {
      res.writeHead(404);
      res.end();
      return;
    }
    const endpoint = name as DashHookEndpoint;
    this.readHookBody(req, res, ptyId, maxBodyBytes(endpoint), (payload) => {
      const output = this.routes[endpoint]({
        ptyId,
        payload,
        headers: req.headers,
        query: url.searchParams,
      });
      // Empty without an output (not 'ok'): text would be injected into
      // Claude's conversation context.
      res.writeHead(200);
      res.end(output && JSON.stringify(output));
    });
  }

  /**
   * A post of Dash's mod. Unlike a hook's it needs the task's token: what it
   * carries is drawn as Claude's words, and any program here can reach the port.
   */
  private handleLive(req: http.IncomingMessage, res: http.ServerResponse, ptyId: string): void {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    if (!this.ports.isHookTarget(ptyId) || !this.ports.mod.isFrom(ptyId, token)) {
      res.writeHead(401, { Connection: 'close' });
      res.end(() => req.destroy());
      return;
    }
    this.readJsonBody(req, res, MAX_HOOK_BODY_BYTES, (payload) => {
      const answer = this.ports.mod.take(ptyId, payload);
      if (!answer) {
        res.writeHead(400);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answer));
    });
  }

  stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
      this._port = 0;
    }
    this.removePortFile();
  }

  private writePortFile(port: number): void {
    try {
      const file = getHookPortFilePath();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${port}\n`);
    } catch (err) {
      caught('hookServer.portFile', err, 'the port file was not written');
    }
  }

  private removePortFile(): void {
    try {
      fs.rmSync(getHookPortFilePath(), { force: true });
    } catch {
      // Best effort — a stale file is overwritten on the next start.
    }
  }
}

export const hookServer = new HookServerImpl();
