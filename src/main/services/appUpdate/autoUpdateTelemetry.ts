import type { AutoUpdateStatus } from '@shared/autoUpdate';
import type { TelemetryEvent } from '@main/services/telemetry';

/** electron-updater's codes (`ERR_UPDATER_…`) and Node's (`ENOTFOUND`); a path or message never passes. */
const ERROR_CODE = /^[A-Za-z][A-Za-z0-9_.:-]{0,47}$/;

/** Chromium's network errors (offline, DNS) reach the updater as a bare
 *  message, `net::ERR_INTERNET_DISCONNECTED`, with no `code`. */
const NET_ERROR = /\bnet::(ERR_[A-Z0-9_]{1,40})\b/;

/** An error's `code` when it is identifier-shaped, else its Chromium network error, else `unknown`. */
export function updateErrorCode(err: unknown): string {
  const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
  if (typeof code === 'string' && ERROR_CODE.test(code)) return code;
  const net = typeof message === 'string' ? NET_ERROR.exec(message) : null;
  return net ? `net::${net[1]}` : 'unknown';
}

/** Where in the update a failure happened, from the status it failed in. */
function stageOf({ state, checkStartedAt }: AutoUpdateStatus): 'check' | 'download' | 'install' {
  // Checks go on while an update is available or ready.
  if (checkStartedAt !== null) return 'check';
  if (state === 'downloading' || state === 'available') return 'download';
  if (state === 'ready') return 'install';
  return 'check';
}

/**
 * Dash's own update as analytics (docs/telemetry.md): an update found and
 * downloaded once per version per run (electron-updater announces it again on
 * every check), a failure once per stage and code. Pure.
 */
export class UpdateTelemetry {
  private readonly sent = new Set<string>();

  constructor(private readonly currentVersion: string) {}

  available(toVersion: string): TelemetryEvent<'app_update_available'> | null {
    return this.once(`available:${toVersion}`, {
      event: 'app_update_available',
      properties: { from_version: this.currentVersion, to_version: toVersion },
    });
  }

  downloaded(toVersion: string): TelemetryEvent<'app_update_downloaded'> | null {
    return this.once(`downloaded:${toVersion}`, {
      event: 'app_update_downloaded',
      properties: { from_version: this.currentVersion, to_version: toVersion },
    });
  }

  /** `status` is the one the failure happened in (before it is folded in);
   *  `stage` says where when the status can't. */
  failed(
    status: AutoUpdateStatus,
    err: unknown,
    stage = stageOf(status),
  ): TelemetryEvent<'app_update_failed'> | null {
    const code = updateErrorCode(err);
    return this.once(`failed:${stage}:${code}`, {
      event: 'app_update_failed',
      properties: {
        stage,
        error_code: code,
        from_version: this.currentVersion,
        ...(status.newest && { to_version: status.newest.version }),
      },
    });
  }

  private once<E extends TelemetryEvent>(key: string, event: E): E | null {
    if (this.sent.has(key)) return null;
    this.sent.add(key);
    return event;
  }
}
