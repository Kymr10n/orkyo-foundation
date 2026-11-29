/**
 * Admin API client for the site-administration surfaces every edition has: break-glass
 * sessions, platform runtime settings, diagnostics.
 *
 * These endpoints require the site-admin role in Keycloak. The multi-tenant provisioning
 * surfaces (tenants, users, memberships, quotas, platform audit) are SaaS-only and live in
 * orkyo-saas's `lib/api/`, built on the same `api-client`.
 */

import { apiGet, apiPost, apiPut } from '../core/api-client';
import { API_PATHS } from '../core/api-paths';
import { ApiError } from '../core/api-utils';

export interface BreakGlassSessionStatus {
  sessionId: string;
  /** Slug of the tenant the session targets. Only present on the GET status response. */
  tenantSlug?: string;
  reason?: string;
  createdAt: string;
  expiresAt: string;
  /** Hard cap: createdAt + BreakGlassSessionAbsoluteCap. Renewals can never extend past this. */
  absoluteExpiresAt: string;
}

/**
 * Audit break-glass entry when site-admin accesses a tenant.
 * Returns the full session metadata (including the hard cap) so the caller can
 * drive a countdown banner on the tenant page.
 */
export async function auditBreakGlassEntry(
  tenantSlug: string,
  reason?: string,
): Promise<BreakGlassSessionStatus> {
  return apiPost<BreakGlassSessionStatus>(
    API_PATHS.ADMIN.BREAK_GLASS_ENTRY,
    { tenantSlug, reason },
  );
}

/**
 * Audit break-glass exit when site-admin leaves a tenant
 */
export async function auditBreakGlassExit(sessionId: string): Promise<void> {
  await apiPost<{ success: boolean }>(
    API_PATHS.ADMIN.BREAK_GLASS_EXIT,
    { sessionId }
  );
}

/**
 * Extend an active break-glass session. Returns the renewed session metadata.
 * If the session has reached the absolute hard cap the backend responds 410 Gone
 * with `code: break_glass_hard_cap_reached` and `handleApiError` will route the
 * admin back to /admin — so callers don't need their own hard-cap handling.
 */
export async function renewBreakGlassSession(sessionId: string): Promise<BreakGlassSessionStatus> {
  return apiPost<BreakGlassSessionStatus>(API_PATHS.ADMIN.BREAK_GLASS_RENEW, { sessionId });
}

/**
 * Read the current break-glass session for a tenant. Used to drive the countdown
 * banner and to detect external revocation. Returns null when there is no active
 * session for this admin / tenant pair (404, with or without `break_glass_expired`).
 * Any other failure is rethrown: a 500 while the session is live must not read as
 * "no session".
 */
export async function getBreakGlassSessionStatus(
  tenantSlug: string,
): Promise<BreakGlassSessionStatus | null> {
  try {
    return await apiGet<BreakGlassSessionStatus>(API_PATHS.ADMIN.breakGlassSession(tenantSlug));
  } catch (err) {
    // handleApiError already handled the redirect case for `break_glass_expired`.
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

// ============================================================================
// Platform Settings (admin settings endpoint)
// ============================================================================

export interface AdminSettingsResponse {
  runtime: {
    defaultTimezone: string;
    workingHoursStart: string;
    workingHoursEnd: string;
    holidayProviderEnabled: boolean;
    brandingName: string;
    brandingLogoUrl: string;
  };
  deployment: {
    publicUrl: string;
    authPublicUrl: string;
    smtpHost: string;
    smtpPort: number;
    keycloakRealm: string;
    logLevel: string;
  };
  systemInfo: {
    version: string;
    databaseStatus: string;
    smtpConfigured: boolean;
    authProvider: string;
    authRealm: string;
  };
}

export async function getAdminSettings(): Promise<AdminSettingsResponse> {
  return apiGet<AdminSettingsResponse>(API_PATHS.ADMIN.SETTINGS);
}

export async function updateAdminSettings(
  settings: Record<string, string>,
): Promise<{ runtime: AdminSettingsResponse['runtime']; updatedKeys: string[] }> {
  return apiPut<{ runtime: AdminSettingsResponse['runtime']; updatedKeys: string[] }>(
    API_PATHS.ADMIN.SETTINGS,
    { settings },
  );
}

// ============================================================================
// Diagnostics
// ============================================================================

export interface DiagnosticsResponse {
  version: string;
  build: string;
  deploymentMode: string;
  logLevel: string;
  database: {
    status: string;
    migrationsApplied: number;
    tenantCount: number;
  };
  smtp: {
    status: string;
    host: string;
  };
  auth: {
    status: string;
    provider: string;
    realm: string;
  };
  worker: {
    status: string;
    lastActivity: string | null;
  };
  modules: {
    observability: boolean;
    logAggregation: boolean;
  };
}

export async function getAdminDiagnostics(): Promise<DiagnosticsResponse> {
  return apiGet<DiagnosticsResponse>(API_PATHS.ADMIN.DIAGNOSTICS);
}
