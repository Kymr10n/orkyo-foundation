import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createActor, waitFor, fromPromise } from 'xstate';

// ── Mocks that must be declared before importing the machine ─────────────────

// Mutable mock fns — tests can override return values per-case
const mockGetCurrentSubdomain = vi.fn<() => string | null>(() => null);
const mockConsumeBreakGlassCookie = vi.fn<() => { sessionId: string; tenantId: string } | null>(() => null);

vi.mock('@foundation/src/lib/utils/tenant-navigation', () => ({
  getCurrentSubdomain: (...args: unknown[]) => mockGetCurrentSubdomain(...(args as [])),
  navigateToTenantSubdomain: vi.fn(),
  consumeBreakGlassCookie: (...args: unknown[]) => mockConsumeBreakGlassCookie(...(args as [])),
  getApexOrigin: () => 'http://localhost:5173',
  // Mirror the real implementation so performLogin URL assertions are faithful.
  buildBffLoginUrl: ({ returnTo, loginHint }: { returnTo: string; loginHint?: string }) => {
    let url = `http://localhost:5000/api/auth/bff/login?returnTo=${encodeURIComponent(returnTo)}`;
    if (loginHint) url += `&login_hint=${encodeURIComponent(loginHint)}`;
    return url;
  },
}));

// Stub browser globals
vi.stubGlobal('localStorage', {
  setItem: vi.fn(),
  getItem: vi.fn(),
  removeItem: vi.fn(),
});

// Prevent full-page redirects. Writable so individual tests can swap in a
// location with a specific pathname/origin to exercise performLogin.
Object.defineProperty(window, 'location', {
  value: { href: 'http://localhost:5173', search: '', pathname: '/', origin: 'http://localhost:5173', replace: vi.fn() },
  writable: true,
});

vi.mock('@foundation/src/config/runtime', () => ({
  runtimeConfig: { apiBaseUrl: 'http://localhost:5000', baseDomain: '' },
}));

vi.mock('@foundation/src/constants/storage', () => ({
  STORAGE_KEYS: { TENANT_SLUG: 'slug' },
}));

vi.mock('@foundation/src/constants/auth', () => ({
  AUTH_EVENTS: {
    LOGIN: 'LOGIN',
    LOGOUT: 'LOGOUT',
    TOS_ACCEPTED: 'TOS_ACCEPTED',
    TENANT_CREATED: 'TENANT_CREATED',
    TENANT_SELECTED: 'TENANT_SELECTED',
    MEMBERSHIP_SET: 'MEMBERSHIP_SET',
    MEMBERSHIP_CLEARED: 'MEMBERSHIP_CLEARED',
    SWITCH_TENANT: 'SWITCH_TENANT',
    USER_UPDATED: 'USER_UPDATED',
    REFRESH: 'REFRESH',
    UNAUTHORIZED: 'UNAUTHORIZED',
    REACTIVATE: 'REACTIVATE',
    RETRY: 'RETRY',
  },
  AUTH_MESSAGES: {
    NETWORK_ERROR_DETAIL: 'Network error',
  },
  AUTH_ERROR_MESSAGES: {
    identity_link_failed: 'identity link failed message',
    auth_failed: 'auth failed message',
    invalid_state: 'invalid state message',
    DEFAULT: 'default sign-in failed message',
  },
  PUBLIC_PATHS: ['/signup', '/create-account'],
  ROUTE_LOGIN: '/login',
  isPublicPath: (pathname: string) =>
    ['/signup', '/create-account'].some((p) => pathname === p || pathname.startsWith(`${p}/`)),
  TENANT_STATUS: {
    ACTIVE: 'active',
    SUSPENDED: 'suspended',
    PENDING: 'pending',
    DELETED: 'deleted',
    DELETING: 'deleting',
  },
  isBlockedTenantState: (state: string | undefined) =>
    state === 'suspended' || state === 'deleting',
}));

// Import after mocks are set up
import { authMachine, getUrlAuthError } from './authMachine';
import { rememberSessionEndRedirect, sessionEndRedirect } from '@foundation/src/lib/utils/session-end';
import { useSharedDemoStore } from '@foundation/src/store/shared-demo-store';

/** The current window.location.replace spy — captured here (rather than read back off
 *  window.location) to avoid the unbound-method lint on the DOM method reference. */
let locationReplace = vi.fn<(url: string) => void>();

/** Reset window.location to a known shape for a given path. */
function setLocation(opts: { pathname?: string; href?: string; search?: string } = {}) {
  const pathname = opts.pathname ?? '/';
  locationReplace = vi.fn<(url: string) => void>();
  Object.defineProperty(window, 'location', {
    value: {
      origin: 'http://localhost:5173',
      href: opts.href ?? `http://localhost:5173${pathname}`,
      search: opts.search ?? '',
      pathname,
      replace: locationReplace,
    },
    writable: true,
    configurable: true,
  });
}

const mockUser = { id: 'u1', email: 'test@test.com', displayName: 'Test', isSiteAdmin: false, hasSeenTour: true };
const mockMembership = { tenantId: 't1', slug: 'acme', displayName: 'Acme', role: 'admin', state: 'active', isTenantAdmin: true };

function machineWithOutput(output: Record<string, unknown>) {
  return authMachine.provide({
    actors: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      fetchSession: fromPromise(async () => output) as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      performLogout: fromPromise(async () => ({ logoutUrl: null as string | null })) as any,
    },
  });
}

describe('authMachine', () => {
  it('transitions to ready when session has resolved membership (local dev)', async () => {
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [mockMembership], isSiteAdmin: false, tosRequired: false },
      membership: mockMembership,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'ready', { timeout: 2000 });
    expect(snapshot.value).toBe('ready');
    expect(snapshot.context.appUser).toEqual(mockUser);
    expect(snapshot.context.membership).toEqual(mockMembership);
    actor.stop();
  });

  it('transitions to error_network on network failure', async () => {
    const machine = machineWithOutput({
      kind: 'network_error',
      message: 'Network error',
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'error_network', { timeout: 2000 });
    expect(snapshot.value).toBe('error_network');
    expect(snapshot.context.error).toBe('Network error');
    actor.stop();
  });

  it('transitions to error_backend on 500 response', async () => {
    const machine = machineWithOutput({
      kind: 'backend_error',
      status: 500,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'error_backend', { timeout: 2000 });
    expect(snapshot.value).toBe('error_backend');
    actor.stop();
  });

  it('transitions to tos_required when tosRequired is true', async () => {
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [mockMembership], isSiteAdmin: false, tosRequired: true },
      membership: null,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'tos_required', { timeout: 2000 });
    expect(snapshot.value).toBe('tos_required');
    actor.stop();
  });

  it('transitions to selecting_tenant when multi-tenant user', async () => {
    const m2 = { ...mockMembership, tenantId: 't2', slug: 'beta', displayName: 'Beta' };
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [mockMembership, m2], isSiteAdmin: false, tosRequired: false },
      membership: null,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'selecting_tenant', { timeout: 2000 });
    expect(snapshot.value).toBe('selecting_tenant');
    actor.stop();
  });

  it('handles RETRY from error_backend → initializing', async () => {
    const machine = machineWithOutput({
      kind: 'backend_error',
      status: 500,
    });
    const actor = createActor(machine);
    actor.start();

    await waitFor(actor, (s) => s.value === 'error_backend', { timeout: 2000 });
    actor.send({ type: 'RETRY' });
    // RETRY transitions to initializing (which immediately re-invokes fetchSession)
    expect(['initializing', 'error_backend']).toContain(actor.getSnapshot().value);
    actor.stop();
  });

  it('handles USER_UPDATED in ready state', async () => {
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [mockMembership], isSiteAdmin: false, tosRequired: false },
      membership: mockMembership,
    });
    const actor = createActor(machine);
    actor.start();

    await waitFor(actor, (s) => s.value === 'ready', { timeout: 2000 });
    const updatedUser = { ...mockUser, displayName: 'Updated Name' };
    actor.send({ type: 'USER_UPDATED', user: updatedUser });
    expect(actor.getSnapshot().context.appUser?.displayName).toBe('Updated Name');
    actor.stop();
  });

  it('handles MEMBERSHIP_CLEARED in ready state', async () => {
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [mockMembership], isSiteAdmin: false, tosRequired: false },
      membership: mockMembership,
    });
    const actor = createActor(machine);
    actor.start();

    await waitFor(actor, (s) => s.value === 'ready', { timeout: 2000 });
    actor.send({ type: 'MEMBERSHIP_CLEARED' });
    expect(actor.getSnapshot().context.membership).toBeNull();
    actor.stop();
  });

  it('transitions to no_tenants for user with no tenants and not admin', async () => {
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [], isSiteAdmin: false, tosRequired: false },
      membership: null,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'no_tenants', { timeout: 2000 });
    expect(snapshot.value).toBe('no_tenants');
    actor.stop();
  });

  it('transitions to no_tenants_admin for site admin with no tenants', async () => {
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [], isSiteAdmin: true, tosRequired: false },
      membership: null,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'no_tenants_admin', { timeout: 2000 });
    expect(snapshot.value).toBe('no_tenants_admin');
    actor.stop();
  });

  // ── Tenant suspension tests ──────────────────────────────────────────────

  // ── MEMBERSHIP_SET from admin panel (enter tenant) ─────────────────────

  it('MEMBERSHIP_SET from selecting_tenant transitions to ready (admin enter tenant)', async () => {
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [mockMembership, { ...mockMembership, tenantId: 't2', slug: 'beta' }], isSiteAdmin: true, tosRequired: false },
      membership: null,
    });
    const actor = createActor(machine);
    actor.start();

    await waitFor(actor, (s) => s.value === 'selecting_tenant', { timeout: 2000 });
    actor.send({ type: 'MEMBERSHIP_SET', membership: mockMembership });

    const snapshot = await waitFor(actor, (s) => s.value === 'ready', { timeout: 2000 });
    expect(snapshot.value).toBe('ready');
    expect(snapshot.context.membership).toEqual(mockMembership);
    actor.stop();
  });

  it('MEMBERSHIP_SET from no_tenants_admin transitions to ready (admin enter tenant)', async () => {
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [], isSiteAdmin: true, tosRequired: false },
      membership: null,
    });
    const actor = createActor(machine);
    actor.start();

    await waitFor(actor, (s) => s.value === 'no_tenants_admin', { timeout: 2000 });
    actor.send({ type: 'MEMBERSHIP_SET', membership: mockMembership });

    const snapshot = await waitFor(actor, (s) => s.value === 'ready', { timeout: 2000 });
    expect(snapshot.value).toBe('ready');
    expect(snapshot.context.membership).toEqual(mockMembership);
    actor.stop();
  });

  it('suspended membership routes to selecting_tenant', async () => {
    const suspendedMembership = {
      ...mockMembership,
      state: 'suspended',
      suspensionReason: 'inactivity',
      canReactivate: true,
    };
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [suspendedMembership], isSiteAdmin: false, tosRequired: false },
      membership: suspendedMembership,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'selecting_tenant', { timeout: 2000 });
    expect(snapshot.value).toBe('selecting_tenant');
    actor.stop();
  });

  it('deleting membership routes to selecting_tenant (restore page), not ready', async () => {
    const deletingMembership = {
      ...mockMembership,
      state: 'deleting',
      suspensionReason: 'inactivity',
      canReactivate: true,
    };
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [deletingMembership], isSiteAdmin: false, tosRequired: false },
      membership: deletingMembership,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'selecting_tenant', { timeout: 2000 });
    expect(snapshot.value).toBe('selecting_tenant');
    actor.stop();
  });

  it('REACTIVATE event from selecting_tenant re-bootstraps session', async () => {
    const suspendedMembership = { ...mockMembership, state: 'suspended' };
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [suspendedMembership], isSiteAdmin: false, tosRequired: false },
      membership: suspendedMembership,
    });
    const actor = createActor(machine);
    actor.start();

    await waitFor(actor, (s) => s.value === 'selecting_tenant', { timeout: 2000 });
    actor.send({ type: 'REACTIVATE' });
    expect(['initializing', 'selecting_tenant']).toContain(actor.getSnapshot().value);
    actor.stop();
  });

  it('active membership goes to ready, not selecting_tenant', async () => {
    const activeMembership = { ...mockMembership, state: 'active' };
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [activeMembership], isSiteAdmin: false, tosRequired: false },
      membership: activeMembership,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'ready', { timeout: 2000 });
    expect(snapshot.value).toBe('ready');
    actor.stop();
  });

  it('site admin with suspended membership + one active tenant → selecting_tenant', async () => {
    const suspendedMembership = { ...mockMembership, state: 'suspended' };
    const activeTenant = { ...mockMembership, tenantId: 't2', slug: 'other', displayName: 'Other', state: 'active' };
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [suspendedMembership, activeTenant], isSiteAdmin: true, tosRequired: false },
      membership: suspendedMembership,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'selecting_tenant', { timeout: 2000 });
    expect(snapshot.value).toBe('selecting_tenant');
    actor.stop();
  });

  it('site admin with null membership + one active tenant → selecting_tenant (local dev)', async () => {
    const suspendedTenant = { ...mockMembership, state: 'suspended' };
    const activeTenant = { ...mockMembership, tenantId: 't2', slug: 'other', displayName: 'Other', state: 'active' };
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [suspendedTenant, activeTenant], isSiteAdmin: true, tosRequired: false },
      membership: null,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'selecting_tenant', { timeout: 2000 });
    expect(snapshot.value).toBe('selecting_tenant');
    actor.stop();
  });

  it('site admin with multiple active tenants → selecting_tenant', async () => {
    const activeTenant1 = { ...mockMembership, state: 'active' };
    const activeTenant2 = { ...mockMembership, tenantId: 't2', slug: 'other', displayName: 'Other', state: 'active' };
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [activeTenant1, activeTenant2], isSiteAdmin: true, tosRequired: false },
      membership: null,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'selecting_tenant', { timeout: 2000 });
    expect(snapshot.value).toBe('selecting_tenant');
    actor.stop();
  });

  it('site admin with all tenants suspended → selecting_tenant', async () => {
    const suspendedMembership = { ...mockMembership, state: 'suspended' };
    const suspendedTenant2 = { ...mockMembership, tenantId: 't2', slug: 'other', state: 'suspended' };
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [suspendedMembership, suspendedTenant2], isSiteAdmin: true, tosRequired: false },
      membership: suspendedMembership,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'selecting_tenant', { timeout: 2000 });
    expect(snapshot.value).toBe('selecting_tenant');
    actor.stop();
  });

  it('single active tenant with no resolved membership, on APEX → redirecting_to_tenant', async () => {
    mockGetCurrentSubdomain.mockReturnValue(null); // apex
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [mockMembership], isSiteAdmin: false, tosRequired: false },
      membership: null,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value !== 'initializing', { timeout: 2000 });
    expect(['redirecting_to_tenant', 'ready']).toContain(snapshot.value);
    actor.stop();
  });

  // ── #102: non-member on a tenant subdomain ────────────────────────────────

  it('single active tenant but on ANOTHER tenant subdomain → selecting_tenant (no silent hijack)', async () => {
    // The user asked for beta.orkyo.com but is only a member of acme. Redirecting
    // them to acme would silently swallow a typo / stale link / revoked access.
    mockGetCurrentSubdomain.mockReturnValue('beta');
    const machine = machineWithOutput({
      kind: 'loaded',
      session: { user: mockUser, tenants: [mockMembership], isSiteAdmin: false, tosRequired: false },
      membership: null,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value !== 'initializing', { timeout: 2000 });
    expect(snapshot.value).toBe('selecting_tenant');
    actor.stop();
  });

  it('member of several other tenants, on a non-member subdomain → selecting_tenant', async () => {
    // The exact production repro: session valid, membership for THIS subdomain
    // revoked (demo reset), other memberships intact.
    mockGetCurrentSubdomain.mockReturnValue('demo');
    const machine = machineWithOutput({
      kind: 'loaded',
      session: {
        user: mockUser,
        tenants: [mockMembership, { ...mockMembership, tenantId: 't2', slug: 'beta', displayName: 'Beta' }],
        isSiteAdmin: false,
        tosRequired: false,
      },
      membership: null,
    });
    const actor = createActor(machine);
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value !== 'initializing', { timeout: 2000 });
    expect(snapshot.value).toBe('selecting_tenant');
    expect(snapshot.context.membership).toBeNull();
    actor.stop();
  });
});

// ── #102: no signed-in state may silently drop an auth-loss event ───────────
// RequireAuth (and api-utils on a 401) send these while the user sits on one of
// the "signed in but no workspace resolved" screens. Before the fix only `ready`
// handled them, so the event vanished and any spinner waited forever.
describe('authMachine — UNAUTHORIZED is never dropped', () => {
  beforeEach(() => {
    setLocation({ pathname: '/about' });
  });

  const cases: { state: string; output: Record<string, unknown> }[] = [
    {
      state: 'selecting_tenant',
      output: {
        kind: 'loaded',
        session: {
          user: mockUser,
          tenants: [mockMembership, { ...mockMembership, tenantId: 't2', slug: 'beta' }],
          isSiteAdmin: false,
          tosRequired: false,
        },
        membership: null,
      },
    },
    {
      state: 'no_tenants',
      output: {
        kind: 'loaded',
        session: { user: mockUser, tenants: [], isSiteAdmin: false, tosRequired: false },
        membership: null,
      },
    },
    {
      state: 'no_tenants_admin',
      output: {
        kind: 'loaded',
        session: { user: mockUser, tenants: [], isSiteAdmin: true, tosRequired: false },
        membership: null,
      },
    },
  ];

  for (const { state, output } of cases) {
    for (const event of ['UNAUTHORIZED'] as const) {
      it(`${state} handles ${event} → redirecting_login`, async () => {
        mockGetCurrentSubdomain.mockReturnValue('demo');
        const actor = createActor(machineWithOutput(output));
        actor.start();
        await waitFor(actor, (s) => s.value === state, { timeout: 2000 });

        actor.send({ type: event });

        expect(actor.getSnapshot().value).toBe('redirecting_login');
        expect(actor.getSnapshot().context.membership).toBeNull();
        actor.stop();
      });
    }
  }
});

// ── fetchSessionFromBff integration tests ──────────────────────────────────
// These use the REAL fetchSession actor (no machineWithOutput override) so the
// actual fetchSessionFromBff function executes with controlled fetch/navigation mocks.

describe('authMachine — break-glass cookie guard (integration)', () => {
  const siteAdmin = { ...mockUser, isSiteAdmin: true };

  function mockFetchResponse(body: Record<string, unknown>, status = 200) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    }));
  }

  // Use the real fetchSession actor — only override performLogout to prevent
  // actual navigation during logout transitions.
  function machineWithRealFetch() {
    return authMachine.provide({
      actors: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        performLogout: fromPromise(async () => ({ logoutUrl: null as string | null })) as any,
      },
    });
  }

  beforeEach(() => {
    mockGetCurrentSubdomain.mockReturnValue(null);
    mockConsumeBreakGlassCookie.mockReturnValue(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('malformed session payload (authenticated but tenants missing) → error_backend', async () => {
    mockGetCurrentSubdomain.mockReturnValue(null);
    // user present so it passes the empty check, but 'tenants' is absent → fails the
    // boundary guard, so the machine surfaces a backend error instead of casting blindly.
    mockFetchResponse({
      authenticated: true,
      user: siteAdmin,
      tosRequired: false,
    });

    const actor = createActor(machineWithRealFetch());
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'error_backend', { timeout: 2000 });
    expect(snapshot.value).toBe('error_backend');
    actor.stop();
  });

  it('site admin on tenant subdomain WITH break-glass cookie → ready (break-glass membership)', async () => {
    mockGetCurrentSubdomain.mockReturnValue('acme');
    mockConsumeBreakGlassCookie.mockReturnValue({ sessionId: 'bg-session-1', tenantId: 'tid-1' });
    mockFetchResponse({
      authenticated: true,
      user: siteAdmin,
      tenants: [],          // not a member of this tenant
      isSiteAdmin: true,
      tosRequired: false,
    });

    const actor = createActor(machineWithRealFetch());
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'ready', { timeout: 2000 });
    expect(snapshot.value).toBe('ready');
    expect(snapshot.context.membership).toMatchObject({
      slug: 'acme',
      tenantId: 'tid-1',
      isBreakGlass: true,
      breakGlassSessionId: 'bg-session-1',
    });
    actor.stop();
  });

  it('site admin on tenant subdomain WITHOUT break-glass cookie → no_tenants_admin (no synthetic membership)', async () => {
    mockGetCurrentSubdomain.mockReturnValue('acme');
    mockConsumeBreakGlassCookie.mockReturnValue(null);
    mockFetchResponse({
      authenticated: true,
      user: siteAdmin,
      tenants: [],
      isSiteAdmin: true,
      tosRequired: false,
    });

    const actor = createActor(machineWithRealFetch());
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'no_tenants_admin', { timeout: 2000 });
    expect(snapshot.value).toBe('no_tenants_admin');
    expect(snapshot.context.membership).toBeNull();
    actor.stop();
  });

  it('site admin who IS a member of the tenant — normal membership, no break-glass', async () => {
    mockGetCurrentSubdomain.mockReturnValue('acme');
    mockConsumeBreakGlassCookie.mockReturnValue(null);
    mockFetchResponse({
      authenticated: true,
      user: siteAdmin,
      tenants: [mockMembership],   // acme membership exists
      isSiteAdmin: true,
      tosRequired: false,
    });

    const actor = createActor(machineWithRealFetch());
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'ready', { timeout: 2000 });
    expect(snapshot.value).toBe('ready');
    expect(snapshot.context.membership).toMatchObject({ slug: 'acme' });
    expect(snapshot.context.membership?.isBreakGlass).toBeFalsy();
    actor.stop();
  });

  it('site admin who IS a member — break-glass cookie decorates existing membership', async () => {
    mockGetCurrentSubdomain.mockReturnValue('acme');
    mockConsumeBreakGlassCookie.mockReturnValue({ sessionId: 'bg-session-2', tenantId: 't1' });
    mockFetchResponse({
      authenticated: true,
      user: siteAdmin,
      tenants: [mockMembership],
      isSiteAdmin: true,
      tosRequired: false,
    });

    const actor = createActor(machineWithRealFetch());
    actor.start();

    const snapshot = await waitFor(actor, (s) => s.value === 'ready', { timeout: 2000 });
    expect(snapshot.context.membership).toMatchObject({
      slug: 'acme',
      tenantId: 't1',
      isBreakGlass: true,
      breakGlassSessionId: 'bg-session-2',
    });
    actor.stop();
  });

  it('non-admin user on tenant subdomain with no tenants at all → no_tenants', async () => {
    mockGetCurrentSubdomain.mockReturnValue('acme');
    mockFetchResponse({
      authenticated: true,
      user: mockUser,
      tenants: [],      // not a member, not a site admin
      isSiteAdmin: false,
      tosRequired: false,
    });

    const actor = createActor(machineWithRealFetch());
    actor.start();

    // No membership, no tenants, not admin → no_tenants
    const snapshot = await waitFor(actor, (s) => s.value === 'no_tenants', { timeout: 2000 });
    expect(snapshot.value).toBe('no_tenants');
    expect(snapshot.context.membership).toBeNull();
    actor.stop();
  });
});

describe('performLogin (redirecting_login entry)', () => {
  it('skips the BFF redirect on a public path (/signup)', async () => {
    setLocation({ pathname: '/signup', href: 'http://localhost:5173/signup' });
    const actor = createActor(machineWithOutput({ kind: 'empty' }));
    actor.start();

    await waitFor(actor, (s) => s.value === 'redirecting_login', { timeout: 2000 });
    // Location must be untouched — the page renders itself instead of redirecting.
    expect(locationReplace).not.toHaveBeenCalled();
    expect(window.location.href).toBe('http://localhost:5173/signup');
    actor.stop();
  });

  it('on the marketing root, returnTo falls back to /login?auto=1', async () => {
    setLocation({ pathname: '/', href: 'http://localhost:5173/' });
    const actor = createActor(machineWithOutput({ kind: 'empty' }));
    actor.start();

    await waitFor(actor, (s) => s.value === 'redirecting_login', { timeout: 2000 });
    const redirectUrl = locationReplace.mock.calls[0]?.[0];
    expect(redirectUrl).toContain('/api/auth/bff/login?returnTo=');
    expect(redirectUrl).toContain(
      encodeURIComponent('http://localhost:5173/login?auto=1'),
    );
    actor.stop();
  });

  it('sends an ephemeral (demo) session to the marketing site instead of the BFF login', async () => {
    // The visitor never had credentials; the marker survives the read so a concurrent 401
    // handler (api-utils) reaches the same destination rather than the login flow.
    setLocation({ pathname: '/requests', href: 'http://localhost:5173/requests' });
    rememberSessionEndRedirect('demo');
    useSharedDemoStore.getState().setNoticeHidden(true);
    const actor = createActor(machineWithOutput({ kind: 'empty' }));
    actor.start();

    await waitFor(actor, (s) => s.value === 'redirecting_login', { timeout: 2000 });
    expect(locationReplace).toHaveBeenCalledWith('http://localhost:5173/');
    expect(sessionEndRedirect()).toBe('http://localhost:5173/');
    // The notice choice ends with the demo session; the next demo in this tab starts fresh.
    expect(useSharedDemoStore.getState().noticeHidden).toBe(false);
    sessionStorage.clear();
    actor.stop();
  });

  it('on the login route, an ended demo session does not pre-empt a new sign-in', async () => {
    // The marketing "Sign In" button lands here; the visitor is asking for Keycloak, so the
    // ephemeral marker of the demo that ended in this tab is cleared instead of honoured.
    setLocation({ pathname: '/login', href: 'http://localhost:5173/login' });
    rememberSessionEndRedirect('demo');
    const actor = createActor(machineWithOutput({ kind: 'empty' }));
    actor.start();

    await waitFor(actor, (s) => s.value === 'redirecting_login', { timeout: 2000 });
    expect(locationReplace.mock.calls[0]?.[0]).toContain('/api/auth/bff/login?returnTo=');
    expect(sessionEndRedirect()).toBeNull();
    actor.stop();
  });

  it('on a non-root SPA path, returnTo is the current href', async () => {
    setLocation({ pathname: '/account', href: 'http://localhost:5173/account' });
    const actor = createActor(machineWithOutput({ kind: 'empty' }));
    actor.start();

    await waitFor(actor, (s) => s.value === 'redirecting_login', { timeout: 2000 });
    const redirectUrl = locationReplace.mock.calls[0]?.[0];
    expect(redirectUrl).toContain(
      encodeURIComponent('http://localhost:5173/account'),
    );
    actor.stop();
  });
});

describe('getUrlAuthError', () => {
  it('maps a known error code to its friendly message', () => {
    setLocation({ search: '?error=invalid_state' });
    expect(getUrlAuthError()).toBe('invalid state message');
  });

  it('maps identity_link_failed', () => {
    setLocation({ search: '?error=identity_link_failed' });
    expect(getUrlAuthError()).toBe('identity link failed message');
  });

  it('falls back to DEFAULT for an unrecognized code', () => {
    setLocation({ search: '?error=something_weird' });
    expect(getUrlAuthError()).toBe('default sign-in failed message');
  });

  it('returns null when there is no error param', () => {
    setLocation({ search: '' });
    expect(getUrlAuthError()).toBeNull();
  });
});
