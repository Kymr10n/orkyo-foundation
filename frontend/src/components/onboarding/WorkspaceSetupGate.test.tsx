import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithQuery } from "@foundation/src/test-utils";
import { mockAuth, type MockAuthOptions } from "@foundation/src/test-utils/auth";
import type { CatalogEntry } from "@foundation/src/lib/api/resource-type-catalog-api";

vi.mock("@foundation/src/contexts/AuthContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAuth: vi.fn(),
}));
vi.mock("@foundation/src/lib/api/workspace-setup-api", () => ({
  getWorkspaceSetup: vi.fn(),
  completeWorkspaceSetup: vi.fn(),
}));
vi.mock("@foundation/src/lib/api/resource-type-catalog-api", () => ({
  getResourceTypeCatalog: vi.fn(),
}));

import { useAuth } from "@foundation/src/contexts/AuthContext";
import {
  completeWorkspaceSetup,
  getWorkspaceSetup,
} from "@foundation/src/lib/api/workspace-setup-api";
import { getResourceTypeCatalog } from "@foundation/src/lib/api/resource-type-catalog-api";
import { WorkspaceSetupGate } from "./WorkspaceSetupGate";

const entry = (key: string, plural: string, category: CatalogEntry["category"]): CatalogEntry => ({
  key,
  displayName: plural,
  displayNamePlural: plural,
  description: `About ${plural}`,
  icon: "Box",
  category,
  hasGeometry: category === "Stationary",
  hasDirectoryProfile: false,
  singleGroupMembership: false,
  fieldLabels: [],
  state: "absent",
  resourceCount: 0,
  requestTargetCount: 0,
});

function renderGate(auth: MockAuthOptions = {}) {
  vi.mocked(useAuth).mockReturnValue(mockAuth(auth));
  return renderWithQuery(<WorkspaceSetupGate>the app</WorkspaceSetupGate>, { feedback: true });
}

describe("WorkspaceSetupGate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getWorkspaceSetup).mockResolvedValue({ required: true });
    vi.mocked(getResourceTypeCatalog).mockResolvedValue([
      entry("mill", "Mills", "Stationary"),
      entry("lathe", "Lathes", "Stationary"),
      entry("person", "People", "Mobile"),
    ]);
    vi.mocked(completeWorkspaceSetup).mockImplementation(() => {
      vi.mocked(getWorkspaceSetup).mockResolvedValue({ required: false });
      return Promise.resolve({ required: false });
    });
  });

  it.each<[string, MockAuthOptions]>([
    ["a member who is not an administrator", { role: "editor", isTenantAdmin: false }],
    ["staff on break-glass access", { membership: { isBreakGlass: true } }],
  ])("lets %s straight in without asking the server", (_, auth) => {
    renderGate(auth);
    expect(screen.getByText("the app")).toBeInTheDocument();
    expect(getWorkspaceSetup).not.toHaveBeenCalled();
  });

  it("shows the app when setup is done", async () => {
    vi.mocked(getWorkspaceSetup).mockResolvedValue({ required: false });
    renderGate();
    await waitFor(() => expect(getWorkspaceSetup).toHaveBeenCalled());
    expect(screen.getByText("the app")).toBeInTheDocument();
  });

  it("does not block the app when the status cannot be read", async () => {
    vi.mocked(getWorkspaceSetup).mockRejectedValue(new Error("down"));
    renderGate();
    await waitFor(() => expect(getWorkspaceSetup).toHaveBeenCalled());
    expect(screen.getByText("the app")).toBeInTheDocument();
  });

  it("starts empty and enters the app", async () => {
    renderGate();
    await userEvent.click(await screen.findByRole("button", { name: "Start empty" }));
    expect(completeWorkspaceSetup).toHaveBeenCalledWith([]);
    expect(await screen.findByText("the app")).toBeInTheDocument();
  });

  it("activates individually chosen types", async () => {
    renderGate();
    expect(await screen.findByRole("button", { name: "Activate selected types" })).toBeDisabled();
    const mills = await screen.findByRole("checkbox", { name: "Mills" });
    const people = screen.getByRole("checkbox", { name: "People" });
    await userEvent.click(mills);
    await userEvent.click(people);
    await userEvent.click(mills);
    await userEvent.click(screen.getByRole("button", { name: "Activate 1 selected" }));
    expect(completeWorkspaceSetup).toHaveBeenCalledWith(["person"]);
  });

  it("selects and clears all types", async () => {
    renderGate();
    const all = await screen.findByRole("checkbox", { name: "Select all" });
    await userEvent.click(all);
    await userEvent.click(all);
    expect(screen.getByRole("button", { name: "Activate selected types" })).toBeDisabled();
    await userEvent.click(all);
    await userEvent.click(screen.getByRole("button", { name: "Activate 3 selected" }));
    expect(completeWorkspaceSetup).toHaveBeenCalledWith(["mill", "lathe", "person"]);
  });

  it("stays open and shows the reason when saving fails", async () => {
    vi.mocked(completeWorkspaceSetup).mockRejectedValue(new Error("No connection"));
    renderGate();
    await userEvent.click(await screen.findByRole("button", { name: "Start empty" }));
    expect(await screen.findByText("No connection")).toBeInTheDocument();
    expect(screen.queryByText("the app")).not.toBeInTheDocument();
  });
});
