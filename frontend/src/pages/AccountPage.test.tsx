import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { AccountPage } from "@foundation/src/pages/AccountPage";
import { createTestQueryClient } from "@foundation/src/test-utils";
import { toast } from "sonner";
import { mockAuth } from "@foundation/src/test-utils/auth";
import { useUiActionsStore } from "@foundation/src/store/ui-actions-store";
import type { TenantMembership } from "@foundation/src/contexts/AuthContext";

const { mockRefresh } = vi.hoisted(() => ({
  mockRefresh: vi.fn(),
}));

// Mock navigate
const mockNavigate = vi.fn();
vi.mock("react-router", async () => {
  const actual = await vi.importActual("react-router");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

// Mock AuthContext
const mockSetMembership = vi.fn();
const mockLogout = vi.fn();
let mockMembership: Partial<TenantMembership> | null = null;
let mockIsSiteAdmin = false;
const mockSend = vi.fn();
const mockSetAppUser = vi.fn();

vi.mock("@foundation/src/contexts/AuthContext", () => ({
  useAuth: () =>
    mockAuth({
      membership: mockMembership,
      setMembership: mockSetMembership,
      logout: mockLogout,
      send: mockSend,
      refresh: mockRefresh,
      appUser: { id: "test-user", email: "test@example.com", displayName: "Alex Johnson" },
      isSiteAdmin: mockIsSiteAdmin,
      setAppUser: mockSetAppUser,
    }),
}));

// The "Your person" card: its data and the sheet it mounts (which has its own suite).
const mockGetMyResource = vi.fn();
vi.mock("@foundation/src/lib/api/resources-api", () => ({
  getMyResource: () => mockGetMyResource(),
}));
vi.mock("@foundation/src/lib/api/resource-types-api", () => ({
  getResourceTypes: () => Promise.resolve([{ key: "person", displayName: "Person", photosEnabled: false, icon: "User" }]),
}));
vi.mock("@foundation/src/components/resources/ResourceStatusSheet", () => ({
  ResourceStatusSheet: () => null,
}));

// Mock tenant navigation
vi.mock("@foundation/src/lib/utils/tenant-navigation", () => ({
  navigateToTenantSubdomain: vi.fn(() => false),
  goToApex: vi.fn(),
}));

// Mock tenants-api
const mockGetTenantMemberships = vi.fn();
const mockLeaveTenant = vi.fn();
const mockDeleteTenant = vi.fn();

vi.mock("@foundation/src/lib/api/tenant-account-api", () => ({
  getTenantMemberships: () => mockGetTenantMemberships(),
  leaveTenant: (...args: unknown[]) => mockLeaveTenant(...args),
  deleteTenant: (...args: unknown[]) => mockDeleteTenant(...args),
  exportPersonalData: vi.fn(),
  deleteOwnAccount: vi.fn(),
}));

// Mock security-api (used by Profile tab)
const mockUpdateUserProfile = vi.fn().mockResolvedValue({ message: "ok", displayName: "Bob Smith" });
const mockRequestEmailChange = vi.fn().mockResolvedValue({ message: "ok" });

vi.mock("@foundation/src/lib/api/security-api", () => ({
  getUserProfile: () =>
    Promise.resolve({
      email: "test@example.com",
      firstName: "Alex",
      lastName: "Johnson",
      emailVerified: true,
    }),
  updateUserProfile: (...args: unknown[]) => mockUpdateUserProfile(...args),
  requestEmailChange: (...args: unknown[]) => mockRequestEmailChange(...args),
  getSecurityInfo: () =>
    Promise.resolve({ isFederated: false, canChangePassword: true }),
  getSessions: () => Promise.resolve([]),
  changePassword: vi.fn(),
  revokeSession: vi.fn(),
  logoutAllSessions: vi.fn(),
  getMfaStatus: () =>
    Promise.resolve({ totpEnabled: false, recoveryCodesConfigured: false }),
  removeMfa: vi.fn(),
  enableMfa: vi.fn().mockResolvedValue({ message: "ok" }),
  getPasskeys: () => Promise.resolve([]),
  renamePasskey: vi.fn(),
  removePasskey: vi.fn(),
  getNotificationPreferences: () =>
    Promise.resolve({ announcementEmailOptOut: false }),
  updateNotificationPreferences: vi.fn().mockResolvedValue({ message: "ok" }),
}));

const mockMemberships = [
  {
    tenantId: "tenant-1",
    tenantSlug: "acme-corp",
    tenantDisplayName: "ACME Corporation",
    tenantStatus: "active",
    role: "admin",
    status: "active",
    isOwner: true,
    joinedAt: "2024-01-01T00:00:00Z",
  },
  {
    tenantId: "tenant-2",
    tenantSlug: "test-org",
    tenantDisplayName: "Test Organization",
    tenantStatus: "active",
    role: "editor",
    status: "active",
    isOwner: false,
    joinedAt: "2024-02-01T00:00:00Z",
  },
];

const createWrapper = (initialPath = "/account") => {
  // Production-identical feedback MutationCache (dialog-feedback.md).
  const { queryClient } = createTestQueryClient({ feedback: true });

  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
};

describe("AccountPage", () => {
  beforeEach(() => {
    mockMembership = {
      tenantId: "tenant-1",
      slug: "acme-corp",
    };
    mockIsSiteAdmin = false;
    mockGetTenantMemberships.mockResolvedValue(mockMemberships);
    mockRequestEmailChange.mockResolvedValue({ message: "ok" });
  });

  it("renders loading state initially", async () => {
    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    // Should show loading spinner initially (Loader2 icon with animate-spin class)
    expect(document.querySelector(".animate-spin")).toBeInTheDocument();

    // Wait for async effects to settle
    await waitFor(() => {});
  });

  it("renders user name and email in the header", async () => {
    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      // The page header now uses the standard "Account" title
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Account");
    });
    // Name + email now shown in the profile identity summary
    expect(screen.getAllByText("Alex Johnson").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByText("test@example.com").length,
    ).toBeGreaterThanOrEqual(1);
    // Should show initials avatar
    expect(screen.getByText("AJ")).toBeInTheDocument();
  });

  it("renders memberships after loading", async () => {
    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("ACME Corporation")).toBeInTheDocument();
    });

    expect(screen.getByText("Test Organization")).toBeInTheDocument();
    expect(screen.getByText("acme-corp")).toBeInTheDocument();
    expect(screen.getByText("test-org")).toBeInTheDocument();
  });

  it("displays owner badge for owned tenants", async () => {
    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("ACME Corporation")).toBeInTheDocument();
    });

    // Owner should have delete button, not leave button
    // The owned tenant should show the Crown icon (owner badge)
    const deleteButtons = screen.getAllByRole("button");
    expect(deleteButtons.some((btn) => btn.querySelector("svg"))).toBeTruthy();
  });

  it("displays role badges correctly", async () => {
    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("Admin")).toBeInTheDocument();
    });

    expect(screen.getByText("Editor")).toBeInTheDocument();
  });

  it("marks active tenant", async () => {
    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("Active")).toBeInTheDocument();
    });
  });

  it("handles switch tenant action", async () => {
    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("Test Organization")).toBeInTheDocument();
    });

    // Find and click switch button for non-active tenant
    const switchButtons = screen.getAllByRole("button", { name: /switch/i });
    expect(switchButtons.length).toBeGreaterThan(0);

    fireEvent.click(switchButtons[0]);

    expect(mockSetMembership).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: "test-org",
        displayName: "Test Organization",
        role: "editor",
        isOwner: false,
      }),
    );
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
  });

  it("hides Switch button for suspended tenants", async () => {
    mockGetTenantMemberships.mockResolvedValue([
      ...mockMemberships,
      {
        tenantId: "tenant-3",
        tenantSlug: "frozen-org",
        tenantDisplayName: "Frozen Org",
        tenantStatus: "suspended",
        role: "editor",
        status: "active",
        isOwner: false,
        joinedAt: "2024-03-01T00:00:00Z",
      },
    ]);
    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("Frozen Org")).toBeInTheDocument();
    });

    // Switch buttons should only exist for the non-suspended, non-active tenant
    const switchButtons = screen.queryAllByRole("button", { name: /switch/i });
    // tenant-1 is active (no switch btn), tenant-2 has switch btn, tenant-3 is suspended (no switch btn)
    expect(switchButtons.length).toBe(1);
  });

  it("shows Suspended badge for suspended tenants", async () => {
    mockGetTenantMemberships.mockResolvedValue([
      {
        tenantId: "tenant-3",
        tenantSlug: "frozen-org",
        tenantDisplayName: "Frozen Org",
        tenantStatus: "suspended",
        role: "editor",
        status: "active",
        isOwner: false,
        joinedAt: "2024-03-01T00:00:00Z",
      },
    ]);
    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("Frozen Org")).toBeInTheDocument();
    });

    expect(screen.getByText("Suspended")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /switch/i })).not.toBeInTheDocument();
  });

  it("handles logout action", async () => {
    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("Sign out")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Sign out"));

    expect(mockLogout).toHaveBeenCalled();
  });

  it("has leave button for non-owned tenant", async () => {
    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("Test Organization")).toBeInTheDocument();
    });

    // Verify the page renders with both tenants
    expect(screen.getByText("ACME Corporation")).toBeInTheDocument();
    expect(screen.getByText("Editor")).toBeInTheDocument(); // role badge
    expect(screen.getByRole("button", { name: "Leave Test Organization" })).toBeInTheDocument();
  });

  it("has delete button for owned tenant", async () => {
    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("ACME Corporation")).toBeInTheDocument();
    });

    // Verify owner badge is shown
    expect(screen.getByText("Admin")).toBeInTheDocument(); // role badge for owned tenant
    expect(screen.getByRole("button", { name: "Delete ACME Corporation" })).toBeInTheDocument();
  });

  it("shows error when API fails", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockGetTenantMemberships.mockRejectedValue(
      new Error("Failed to load memberships"),
    );

    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/failed to load memberships/i),
      ).toBeInTheDocument();
    });
    consoleSpy.mockRestore();
  });

  it("shows empty state when user has no memberships", async () => {
    mockGetTenantMemberships.mockResolvedValue([]);

    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/not a member of any organizations/i),
      ).toBeInTheDocument();
    });

    expect(screen.getByText("Create Organization")).toBeInTheDocument();
  });

  it("handles back navigation", async () => {
    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByText("Back")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Back"));

    expect(mockNavigate).toHaveBeenCalledWith(-1);
  });

  it("shows injected account tab when its visibility allows it", async () => {
    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccountPage
          accountTabs={[{
            value: "extra",
            label: "Extra",
            render: () => <div>Extra content</div>,
            isVisible: ({ activeMembership, isSiteAdmin }) => !!activeMembership && !isSiteAdmin,
          }]}
        />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /extra/i })).toBeInTheDocument();
    });
  });

  it("renders only base tabs when no account tabs are provided", async () => {
    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /profile/i })).toBeInTheDocument();
    });

    expect(screen.queryByRole("tab", { name: /extra/i })).not.toBeInTheDocument();
  });

  it("hides injected account tab when its visibility rejects the current context", async () => {
    mockMembership = null;
    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccountPage
          accountTabs={[{
            value: "extra",
            label: "Extra",
            render: () => <div>Extra content</div>,
            isVisible: ({ activeMembership }) => !!activeMembership,
          }]}
        />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("tab", { name: /organizations/i }),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("tab", { name: /security/i })).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: /extra/i }),
    ).not.toBeInTheDocument();
  });

  it("hides injected account tab for site admin when configured that way", async () => {
    mockIsSiteAdmin = true;
    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <AccountPage
          accountTabs={[{
            value: "extra",
            label: "Extra",
            render: () => <div>Extra content</div>,
            isVisible: ({ isSiteAdmin }) => !isSiteAdmin,
          }]}
        />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("tab", { name: /organizations/i }),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("tab", { name: /security/i })).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: /extra/i }),
    ).not.toBeInTheDocument();
  });

  it("hides Create Organization button for site admin", async () => {
    mockIsSiteAdmin = true;
    mockGetTenantMemberships.mockResolvedValue([]);
    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/not a member of any organizations/i),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText("Create Organization")).not.toBeInTheDocument();
  });

  it("shows Create Organization button for regular user with no memberships", async () => {
    mockIsSiteAdmin = false;
    mockGetTenantMemberships.mockResolvedValue([]);
    const Wrapper = createWrapper("/account?tab=organizations");

    render(
      <Wrapper>
        <AccountPage />
      </Wrapper>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/not a member of any organizations/i),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Create Organization")).toBeInTheDocument();
  });

  it("shows Deleting badge and hides actions for deleting tenants", async () => {
    mockGetTenantMemberships.mockResolvedValue([
      {
        tenantId: "tenant-4",
        tenantSlug: "bye-org",
        tenantDisplayName: "Bye Org",
        tenantStatus: "deleting",
        role: "admin",
        status: "active",
        isOwner: true,
        joinedAt: "2024-01-01T00:00:00Z",
      },
    ]);
    const Wrapper = createWrapper("/account?tab=organizations");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByText("Bye Org")).toBeInTheDocument();
    });
    expect(screen.getByText("Deleting")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /switch/i })).not.toBeInTheDocument();
  });

  it("shows email change confirmation as a toast", async () => {
    const Wrapper = createWrapper("/account?email-change=confirmed");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith("Your email address has been updated.", {
        id: "email-change-confirmed",
      });
    });
    expect(screen.queryByText("Your email address has been updated.")).not.toBeInTheDocument();
    // refresh() must NOT be called on confirmed — it causes the auth machine to
    // cycle back through `initializing`, unmounting TenantApp's Toaster before
    // the toast can render (regression guard for the confirmed-toast bug fix).
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("shows email change failure as a toast", async () => {
    const Wrapper = createWrapper("/account?email-change=error");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith("Could not confirm email change", {
        id: "email-change-error",
        description: "Please try again.",
      });
    });
    expect(screen.queryByText("We could not confirm the email change. Please try again.")).not.toBeInTheDocument();
  });

  it.each([
    ["expired", "Email confirmation link expired", "Please request a new email change."],
    ["invalid", "Email confirmation link invalid", "Please request a new email change."],
    ["conflict", "Email address unavailable", "That email address is no longer available. Please choose another one."],
  ])("shows email change %s status as a toast", async (status, title, description) => {
    const Wrapper = createWrapper(`/account?email-change=${status}`);
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith(title, {
        id: `email-change-${status}`,
        description,
      });
    });
  });

  it.each([
    ["success", "success", "Passkey added"],
    ["cancelled", "info", "Passkey setup cancelled"],
    ["error", "error", "Could not add the passkey. Please try again."],
  ] as const)("shows the passkey step's %s result as a toast", async (status, kind, title) => {
    const Wrapper = createWrapper(`/account?tab=security&kc_action_status=${status}`);
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(vi.mocked(toast[kind])).toHaveBeenCalledWith(title, { id: `passkey-${status}` });
    });
  });

  it("ignores an unknown kc_action_status", async () => {
    const Wrapper = createWrapper("/account?kc_action_status=bogus");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Account");
    });
    expect(vi.mocked(toast.success)).not.toHaveBeenCalledWith("Passkey added", expect.anything());
  });

  it("enters name edit mode on Edit click", async () => {
    const Wrapper = createWrapper();
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Account");
    });

    // Click the Edit button on the profile card (it contains Pencil icon)
    const editBtn = screen.getByRole("button", { name: /edit/i });
    fireEvent.click(editBtn);

    // Should now show first/last name inputs
    expect(screen.getByLabelText("First Name")).toBeInTheDocument();
    expect(screen.getByLabelText("Last Name")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /cancel/i })).toBeInTheDocument();
  });

  it("cancels name edit mode", async () => {
    const Wrapper = createWrapper();
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Account");
    });

    fireEvent.click(screen.getByRole("button", { name: /edit/i }));
    expect(screen.getByLabelText("First Name")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    // Should exit edit mode — no more first/last name inputs
    expect(screen.queryByLabelText("First Name")).not.toBeInTheDocument();
  });

  it("opens leave confirmation dialog for non-owned org", async () => {
    const Wrapper = createWrapper("/account?tab=organizations");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByText("Test Organization")).toBeInTheDocument();
    });

    // The non-owned tenant (Test Organization) shows a leave button (LogOut icon)
    // Find the second tenant's action buttons (test-org row has a leave-style button)
    const allButtons = screen.getAllByRole("button");
    // Find button with LogOut icon in the non-owner row — it's a ghost button
    // We need to find it by looking at the test-org row context
    // The leave button is the ghost button that isn't the switch button for test-org
    const leaveBtn = allButtons.find(btn => {
      const svg = btn.querySelector("svg");
      return svg && btn.closest("[class*=rounded-lg]")?.textContent?.includes("Test Organization") &&
        !btn.textContent?.includes("Switch");
    });
    expect(leaveBtn).toBeTruthy();
    fireEvent.click(leaveBtn!);

    await waitFor(() => {
      expect(screen.getByText("Leave Organization?")).toBeInTheDocument();
    });
    expect(screen.getByText(/lose access to this organization/i)).toBeInTheDocument();
  });

  it("opens delete confirmation dialog for owned org", async () => {
    const Wrapper = createWrapper("/account?tab=organizations");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByText("ACME Corporation")).toBeInTheDocument();
    });

    // The owned tenant (ACME) shows a delete button (Trash2 icon)
    const allButtons = screen.getAllByRole("button");
    const deleteBtn = allButtons.find(btn => {
      const svg = btn.querySelector("svg");
      return svg && btn.closest("[class*=rounded-lg]")?.textContent?.includes("ACME Corporation") &&
        !btn.textContent?.includes("Switch");
    });
    expect(deleteBtn).toBeTruthy();
    fireEvent.click(deleteBtn!);

    await waitFor(() => {
      expect(screen.getByText("Delete Organization?")).toBeInTheDocument();
    });
    expect(screen.getByText(/initiate deletion of all organization data/i)).toBeInTheDocument();
  });

  it("renders base tab triggers plus injected account tabs", async () => {
    const Wrapper = createWrapper();
    render(<Wrapper><AccountPage accountTabs={[{ value: "extra", label: "Extra", render: () => <div>Extra</div> }]} /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /profile/i })).toBeInTheDocument();
    });

    expect(screen.getByRole("tab", { name: /organizations/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /security/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /extra/i })).toBeInTheDocument();
  });

  it("renders three tab triggers when no injected account tabs are provided", async () => {
    const Wrapper = createWrapper();
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /profile/i })).toBeInTheDocument();
    });

    expect(screen.getByRole("tab", { name: /organizations/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /security/i })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /extra/i })).not.toBeInTheDocument();
  });

  // --- Leave tenant flow ---

  it("confirms leave and reloads memberships", async () => {
    mockLeaveTenant.mockResolvedValue(undefined);
    const Wrapper = createWrapper("/account?tab=organizations");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByText("Test Organization")).toBeInTheDocument();
    });

    // Find leave button for non-owned tenant
    const allButtons = screen.getAllByRole("button");
    const leaveBtn = allButtons.find(btn => {
      const svg = btn.querySelector("svg");
      return svg && btn.closest("[class*=rounded-lg]")?.textContent?.includes("Test Organization") &&
        !btn.textContent?.includes("Switch");
    });
    fireEvent.click(leaveBtn!);

    await waitFor(() => {
      expect(screen.getByText("Leave Organization?")).toBeInTheDocument();
    });

    // Click Leave in the confirmation dialog
    const confirmLeaveBtn = screen.getByRole("button", { name: /^Leave$/i });
    fireEvent.click(confirmLeaveBtn);

    await waitFor(() => {
      expect(mockLeaveTenant).toHaveBeenCalledWith("tenant-2");
    });
  });

  it("shows error when leave fails", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockLeaveTenant.mockRejectedValue(new Error("Leave failed"));
    const Wrapper = createWrapper("/account?tab=organizations");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByText("Test Organization")).toBeInTheDocument();
    });

    const allButtons = screen.getAllByRole("button");
    const leaveBtn = allButtons.find(btn => {
      const svg = btn.querySelector("svg");
      return svg && btn.closest("[class*=rounded-lg]")?.textContent?.includes("Test Organization") &&
        !btn.textContent?.includes("Switch");
    });
    fireEvent.click(leaveBtn!);

    await waitFor(() => {
      expect(screen.getByText("Leave Organization?")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /^Leave$/i }));

    await waitFor(() => {
      expect(screen.getByText("Leave failed")).toBeInTheDocument();
    });
    consoleSpy.mockRestore();
  });

  // --- Delete tenant flow ---

  it("confirms delete and reloads memberships", async () => {
    mockDeleteTenant.mockResolvedValue(undefined);
    const Wrapper = createWrapper("/account?tab=organizations");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByText("ACME Corporation")).toBeInTheDocument();
    });

    const allButtons = screen.getAllByRole("button");
    const deleteBtn = allButtons.find(btn => {
      const svg = btn.querySelector("svg");
      return svg && btn.closest("[class*=rounded-lg]")?.textContent?.includes("ACME Corporation") &&
        !btn.textContent?.includes("Switch");
    });
    fireEvent.click(deleteBtn!);

    await waitFor(() => {
      expect(screen.getByText("Delete Organization?")).toBeInTheDocument();
    });

    const confirmDeleteBtn = screen.getByRole("button", { name: /delete organization/i });
    // Type-to-confirm, as on the organization settings page: the slug unlocks the button.
    expect(confirmDeleteBtn).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/to confirm/i), { target: { value: "acme-corp" } });
    expect(confirmDeleteBtn).toBeEnabled();
    fireEvent.click(confirmDeleteBtn);

    await waitFor(() => {
      expect(mockDeleteTenant).toHaveBeenCalledWith("tenant-1");
    });
  });

  it("shows error when delete fails", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockDeleteTenant.mockRejectedValue(new Error("Delete failed"));
    const Wrapper = createWrapper("/account?tab=organizations");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByText("ACME Corporation")).toBeInTheDocument();
    });

    const allButtons = screen.getAllByRole("button");
    const deleteBtn = allButtons.find(btn => {
      const svg = btn.querySelector("svg");
      return svg && btn.closest("[class*=rounded-lg]")?.textContent?.includes("ACME Corporation") &&
        !btn.textContent?.includes("Switch");
    });
    fireEvent.click(deleteBtn!);

    await waitFor(() => {
      expect(screen.getByText("Delete Organization?")).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/to confirm/i), { target: { value: "acme-corp" } });
    fireEvent.click(screen.getByRole("button", { name: /delete organization/i }));

    await waitFor(() => {
      expect(screen.getByText("Delete failed")).toBeInTheDocument();
    });
    consoleSpy.mockRestore();
  });

  // --- Save name flow ---

  it("saves profile name via edit form", async () => {
    const Wrapper = createWrapper();
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Account");
    });

    fireEvent.click(screen.getByRole("button", { name: /edit/i }));
    expect(screen.getByLabelText("First Name")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("First Name"), { target: { value: "Bob" } });
    fireEvent.change(screen.getByLabelText("Last Name"), { target: { value: "Smith" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(mockUpdateUserProfile).toHaveBeenCalledWith(
        { firstName: "Bob", lastName: "Smith" },
        expect.any(Object),
      );
    });
  });

  // --- Cancel leave dialog ---

  it("cancels leave dialog without action", async () => {
    const Wrapper = createWrapper("/account?tab=organizations");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByText("Test Organization")).toBeInTheDocument();
    });

    const allButtons = screen.getAllByRole("button");
    const leaveBtn = allButtons.find(btn => {
      const svg = btn.querySelector("svg");
      return svg && btn.closest("[class*=rounded-lg]")?.textContent?.includes("Test Organization") &&
        !btn.textContent?.includes("Switch");
    });
    fireEvent.click(leaveBtn!);

    await waitFor(() => {
      expect(screen.getByText("Leave Organization?")).toBeInTheDocument();
    });

    // Click Cancel
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    await waitFor(() => {
      expect(screen.queryByText("Leave Organization?")).not.toBeInTheDocument();
    });
    expect(mockLeaveTenant).not.toHaveBeenCalled();
  });

  // --- Cancel delete dialog ---

  it("cancels delete dialog without action", async () => {
    const Wrapper = createWrapper("/account?tab=organizations");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      expect(screen.getByText("ACME Corporation")).toBeInTheDocument();
    });

    const allButtons = screen.getAllByRole("button");
    const deleteBtn = allButtons.find(btn => {
      const svg = btn.querySelector("svg");
      return svg && btn.closest("[class*=rounded-lg]")?.textContent?.includes("ACME Corporation") &&
        !btn.textContent?.includes("Switch");
    });
    fireEvent.click(deleteBtn!);

    await waitFor(() => {
      expect(screen.getByText("Delete Organization?")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    await waitFor(() => {
      expect(screen.queryByText("Delete Organization?")).not.toBeInTheDocument();
    });
    expect(mockDeleteTenant).not.toHaveBeenCalled();
  });

  // --- Tab switching ---

  it("switches tabs via URL param", async () => {
    const Wrapper = createWrapper("/account?tab=security");
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => {
      // Security tab should be active
      expect(screen.getByRole("tab", { name: /security/i })).toHaveAttribute("data-state", "active");
    });
  });
});

describe("AccountPage — Your person", () => {
  beforeEach(() => {
    mockMembership = { tenantId: "tenant-1", slug: "acme", displayName: "Acme", role: "viewer", state: "active" };
    mockGetTenantMemberships.mockResolvedValue([]);
  });

  it("shows the linked person and opens its status", async () => {
    mockGetMyResource.mockResolvedValue({
      id: "res-1", name: "Corene Carroll", resourceTypeKey: "person", isActive: true,
    });
    const Wrapper = createWrapper();
    render(<Wrapper><AccountPage /></Wrapper>);

    expect(await screen.findByText("Corene Carroll")).toBeInTheDocument();
    expect(await screen.findByText("Person")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(useUiActionsStore.getState().statusResourceId).toBe("res-1");
  });

  it("says so when the account has no person here", async () => {
    mockGetMyResource.mockResolvedValue(null);
    const Wrapper = createWrapper();
    render(<Wrapper><AccountPage /></Wrapper>);

    expect(await screen.findByText("You are not listed as a person in this workspace.")).toBeInTheDocument();
  });

  it("is absent outside a workspace", async () => {
    mockMembership = null;
    mockGetMyResource.mockResolvedValue(null);
    const Wrapper = createWrapper();
    render(<Wrapper><AccountPage /></Wrapper>);

    await waitFor(() => expect(document.querySelector(".animate-spin")).toBeNull());
    expect(screen.queryByText("Your person")).toBeNull();
    expect(mockGetMyResource).not.toHaveBeenCalled();
  });
});
