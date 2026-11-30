import { isTenantId } from './azCli';

const TIMEOUT_MS = 10_000;

/** How long a lookup that found no tenant stands before it is tried again. */
const NO_TENANT_TTL_MS = 60_000;

/** An organization not backed by Entra answers with the empty GUID. */
const NO_TENANT = '00000000-0000-0000-0000-000000000000';

/** Per organization URL: its tenant lookup, joined while in flight; a found
 *  tenant kept for the run (an organization rarely moves tenant). */
const lookups = new Map<string, { until: number; tenant: Promise<string | null> }>();

async function lookUp(organizationUrl: string, fetchImpl: typeof fetch): Promise<string | null> {
  try {
    // Anonymous, and not followed: the answer's header names the tenant, the
    // redirect after it is only a sign-in page.
    const resp = await fetchImpl(`${organizationUrl}/_apis/connectionData`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const tenant = resp.headers.get('x-vss-resourcetenant')?.trim().toLowerCase() ?? '';
    return isTenantId(tenant) && tenant !== NO_TENANT ? tenant : null;
  } catch {
    return null;
  }
}

/**
 * The Entra tenant Azure DevOps organization `organizationUrl` belongs to,
 * from the `X-VSS-ResourceTenant` header it sends any request, signed in or
 * not; null when it names none (offline, or an organization without Entra).
 * Lets az fetch a token for that tenant, whatever its default subscription.
 */
export function orgTenant(
  organizationUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const key = organizationUrl.replace(/\/+$/, '');
  const held = lookups.get(key);
  if (held && Date.now() < held.until) return held.tenant;
  const tenant = lookUp(key, fetchImpl);
  const entry = { until: Number.POSITIVE_INFINITY, tenant };
  lookups.set(key, entry);
  void tenant.then((t) => {
    if (!t) entry.until = Date.now() + NO_TENANT_TTL_MS;
  });
  return tenant;
}

/** Forget the lookups that found no tenant: asked again when the person says they fixed things. */
export function forgetMissingTenants(): void {
  for (const [key, entry] of lookups) {
    if (entry.until !== Number.POSITIVE_INFINITY) lookups.delete(key);
  }
}
