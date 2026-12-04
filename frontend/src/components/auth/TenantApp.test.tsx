import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { renderWithQuery } from "@foundation/src/test-utils";
import { MemoryRouter } from "react-router";
import type * as ReactRouterDom from "react-router";
import { AUTH_STAGES, AUTH_EVENTS, TENANT_STATUS } from "@foundation/src/constants/auth";

// ── Mock page components ────────────────────────────────────────────────

// AppLayout uses <Outlet> for nested routes — replicate that in the mock
vi.mock("@foundation/src/components/layout/AppLayout", async () => {
  const { Outlet } =
    await vi.importActual<typeof ReactRouterDom>(
      "react-router",
    );
  return {
    AppLayout: () => (
      <div data-testid="app-layout">
        <Outlet />
      </div>
    ),
  };
});
vi.mock("@foundation/src/pages/LoginPage", () => ({
  LoginPage: () => <div data-testid="login-page">Login</div>,
}));
vi.mock("@foundation/src/pages/AboutPage", () => ({
  AboutPage: () => <div data-testid="about-page">About</div>,
}));
vi.mock("@foundation/src/pages/AccountPage", () => ({
  AccountPage: () => <div data-testid="account-page">Account</div>,
}));
vi.mock("@foundation/src/pages/UtilizationPage", () => ({
  UtilizationPage: () => <div data-testid="utilization-page">Utilization</div>,
}));
// The canvas is the whole body of the floorplan surface now — there is no page between them.
// The class page around it is the shell this suite already stubs for every other station route.
vi.mock("@foundation/src/pages/ResourceClassPage", async () => {
  const { Outlet } = await import("react-router");
  return { ResourceClassPage: () => <div data-testid="resource-class-page"><Outlet /></div> };
});
vi.mock("@foundation/src/components/spaces/FloorplanView", () => ({
  FloorplanView: () => <div data-testid="floorplan-view">Floorplan</div>,
}));
vi.mock("@foundation/src/pages/InsightsPage", () => ({
  InsightsPage: () => <div data-testid="insights-page">Insights</div>,
}));
vi.mock("@foundation/src/pages/RequestsPage", () => ({
  RequestsPage: () => <div data-testid="requests-page">Requests</div>,
}));
vi.mock("@foundation/src/pages/SettingsPage", () => ({
  SettingsPage: () => <div data-testid="settings-page">Settings</div>,
}));
vi.mock("@foundation/src/pages/MessagesPage", () => ({
  MessagesPage: () => <div data-testid="messages-page">Messages</div>,
}));
vi.mock("@foundation/src/components/layout/ThemeToggle", () => ({
  ThemeToggle: () => null,
}));
const mockGoToApex = vi.fn();
vi.mock("@foundation/src/lib/utils/tenant-navigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  goToApex: (path: string) => mockGoToApex(path),
}));
vi.mock("@foundation/src/pages/TenantNoAccessPage", () => ({
  TenantNoAccessPage: () => <div data-testid="tenant-no-access-page">No access</div>,
}));

// ── Mock RequireAuth — pass through children ────────────────────────────

vi.mock("@foundation/src/components/auth/RequireAuth", () => ({
  RequireAuth: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// ── Mock useAuth ────────────────────────────────────────────────────────

const mockSend = vi.fn();

vi.mock('@foundation/src/contexts/AuthContext', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAuth: vi.fn(),
}));

import { TenantApp } from "./TenantApp";
import { rememberSessionEndRedirect } from "@foundation/src/lib/utils/session-end";
import { useAuth } from '@foundation/src/contexts/AuthContext';
import { mockAuth, type MockAuthOptions } from '@foundation/src/test-utils/auth';

// ── Helpers ─────────────────────────────────────────────────────────────

function authState(overrides: MockAuthOptions = {}) {
  return mockAuth({ send: mockSend, ...overrides });
}

// The app shell renders inside the product's QueryClientProvider; the break-glass banner reads
// through it.
function renderAt(path: string) {
  return renderWithQuery(
    <MemoryRouter initialEntries={[path]}>
      <TenantApp />
    </MemoryRouter>,
  );
}

// ── Tests ───────────────────────────────────────────────────────────────

describe("TenantApp", () => {
  beforeEach(() => {
    sessionStorage.clear();
    mockGoToApex.mockClear();
    vi.mocked(useAuth).mockReturnValue(authState());
  });

  // ── Shared-demo banner ────────────────────────────────────────────────

  it("shows the shared-demo banner for an ephemeral session", async () => {
    rememberSessionEndRedirect("demo");
    renderAt("/");
    const banner = await screen.findByTestId("shared-demo-banner");
    expect(banner).toHaveTextContent(/Shared demo/);
    expect(banner).toHaveTextContent(/Do not enter real or personal information/);
  });

  it("shows no shared-demo banner for an ordinary session", async () => {
    renderAt("/");
    expect(await screen.findByTestId("app-layout")).toBeInTheDocument();
    expect(screen.queryByTestId("shared-demo-banner")).not.toBeInTheDocument();
  });

  // ── Route rendering ───────────────────────────────────────────────────

  it.each([
    ["/",         "app-layout"],
    ["/about",    "about-page"],
    ["/account",  "account-page"],
    ["/messages", "messages-page"],
    ["/floorplan", "floorplan-view"],
    ["/requests", "requests-page"],
    ["/insights", "insights-page"],
    ["/conflicts","insights-page"],
    ["/settings", "settings-page"],
    ["/login",    "login-page"],
  ])("renders %s", async (path, testId) => {
    renderAt(path);
    expect(await screen.findByTestId(testId)).toBeInTheDocument();
  });

  // ── Unauthenticated redirect ──────────────────────────────────────────

  it("sends LOGIN to the machine when unauthenticated (triggers BFF redirect)", async () => {
    vi.mocked(useAuth).mockReturnValue(
      authState({
        authStage: AUTH_STAGES.UNAUTHENTICATED,
      }),
    );

    renderAt("/");

    await waitFor(() => {
      expect(mockSend).toHaveBeenCalledWith({ type: AUTH_EVENTS.LOGIN });
    });
  });

  it("does not send LOGIN while initializing", () => {
    vi.mocked(useAuth).mockReturnValue(
      authState({
        authStage: AUTH_STAGES.INITIALIZING,
      }),
    );

    renderAt("/");

    expect(mockSend).not.toHaveBeenCalledWith({ type: AUTH_EVENTS.LOGIN });
  });

  // ── Blocked tenant on subdomain: never entered, bounced to the apex selector ──

  it.each([
    ["suspended", TENANT_STATUS.SUSPENDED],
    ["deleting", TENANT_STATUS.DELETING],
  ])("sends a %s organization to the apex selector instead of rendering it", (_label, state) => {
    vi.mocked(useAuth).mockReturnValue(
      authState({
        authStage: AUTH_STAGES.SELECTING_TENANT,
        membership: {
          slug: "the-goo-factory",
          state,
          canReactivate: true,
          suspensionReason: "inactivity",
        },
      }),
    );

    renderAt("/");

    expect(mockGoToApex).toHaveBeenCalledWith("/login?auto=1");
    expect(screen.getByText("Redirecting…")).toBeInTheDocument();
    expect(screen.queryByTestId("app-layout")).not.toBeInTheDocument();
  });

  it("does not bounce when selecting_tenant with active membership", () => {
    vi.mocked(useAuth).mockReturnValue(
      authState({
        authStage: AUTH_STAGES.SELECTING_TENANT,
        membership: {
          slug: "acme",
          state: TENANT_STATUS.ACTIVE,
        },
      }),
    );

    renderAt("/");

    expect(mockGoToApex).not.toHaveBeenCalled();
    expect(screen.queryByTestId("tenant-no-access-page")).not.toBeInTheDocument();
  });

  // ── #102: non-member on a tenant subdomain ──────────────────────────────
  // These stages must NOT reach the route tree: RequireAuth would render
  // "Redirecting to sign in…" and send UNAUTHORIZED into a state that (before
  // the machine fix) ignored it — a permanent spinner.

  it("renders TenantNoAccessPage when selecting_tenant without any membership", () => {
    vi.mocked(useAuth).mockReturnValue(
      authState({
        authStage: AUTH_STAGES.SELECTING_TENANT,
        membership: null,
      }),
    );

    renderAt("/about");

    expect(screen.getByTestId("tenant-no-access-page")).toBeInTheDocument();
    expect(screen.queryByTestId("tenant-suspended-page")).not.toBeInTheDocument();
    expect(screen.queryByTestId("about-page")).not.toBeInTheDocument();
  });

  it("renders TenantNoAccessPage when the user has no tenants at all", () => {
    vi.mocked(useAuth).mockReturnValue(
      authState({ authStage: AUTH_STAGES.NO_TENANTS, membership: null }),
    );

    renderAt("/");

    expect(screen.getByTestId("tenant-no-access-page")).toBeInTheDocument();
  });

  it("renders TenantNoAccessPage for a site admin with no tenants", () => {
    vi.mocked(useAuth).mockReturnValue(
      authState({ authStage: AUTH_STAGES.NO_TENANTS_ADMIN, membership: null }),
    );

    renderAt("/");

    expect(screen.getByTestId("tenant-no-access-page")).toBeInTheDocument();
  });
});
