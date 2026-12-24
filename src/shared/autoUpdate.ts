/** `available`: found, but its download failed (a found update downloads at once). */
export type AutoUpdateState = 'idle' | 'checking' | 'available' | 'downloading' | 'ready';

/** One release the updater found. */
export interface UpdateRelease {
  version: string;
  /** The releases it takes in past the running one, oldest first and without
   *  itself; empty for none, and when the feed can't name them all. */
  includes: string[];
}

/** A found release that never became ready. */
export interface FailedUpdate {
  version: string;
  error: string;
  /** Downloaded, but the platform's installer (Squirrel.Mac) didn't take it. */
  staging: boolean;
}

/**
 * The updater's entire observable state. Broadcast whole on `autoUpdate:status`
 * so the renderer never has to stitch it together from separate events.
 */
export interface AutoUpdateStatus {
  state: AutoUpdateState;
  /** The one waiting update, always the newest found: what `state` is about. */
  newest: UpdateRelease | null;
  /** What a restart installs now: `newest` once ready, or an older one the
   *  updater still holds while `newest` downloads. */
  installable: UpdateRelease | null;
  /** The last download that failed, until another starts or the release is gone. */
  failed: FailedUpdate | null;
  /** While `downloading`: the file is in, and the platform's installer is taking it. */
  staging: boolean;
  /** 0–100 while downloading, else null. */
  percent: number | null;
  /** Epoch ms when a check last finished — found, not found or failed. */
  lastCheckAt: number | null;
  /** Epoch ms when the in-flight check started; null when not checking. */
  checkStartedAt: number | null;
  /** Why the last check or install failed, kept so Settings can explain an
   *  otherwise silent failure; a download's failure is `failed`. */
  lastError: string | null;
  /** False when the updater isn't wired up: dev builds and Windows. */
  initialized: boolean;
}
