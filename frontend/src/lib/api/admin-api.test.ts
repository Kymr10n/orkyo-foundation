import { describe, expect, it, vi } from "vitest";
import * as apiClient from "../core/api-client";
import { API_PATHS } from "../core/api-paths";
import { ApiError } from "../core/api-utils";
import {
  auditBreakGlassEntry,
  auditBreakGlassExit,
  getAdminDiagnostics,
  getAdminSettings,
  getBreakGlassSessionStatus,
  renewBreakGlassSession,
  updateAdminSettings,
} from "./admin-api";

vi.mock("../core/api-client");

// Every function is a thin wrapper: these pin the path, the verb, the body and the params each
// builds. URL building, headers, credentials and error mapping belong to api-client
// (api-client.test.ts); slug encoding to api-paths.

describe("admin-api — paths and bodies", () => {
  it.each([
    ["auditBreakGlassEntry", () => auditBreakGlassEntry("acme", "incident 42"),
      "apiPost", [API_PATHS.ADMIN.BREAK_GLASS_ENTRY, { tenantSlug: "acme", reason: "incident 42" }]],
    ["auditBreakGlassExit", () => auditBreakGlassExit("s1"),
      "apiPost", [API_PATHS.ADMIN.BREAK_GLASS_EXIT, { sessionId: "s1" }]],
    ["renewBreakGlassSession", () => renewBreakGlassSession("s1"),
      "apiPost", [API_PATHS.ADMIN.BREAK_GLASS_RENEW, { sessionId: "s1" }]],
    ["getAdminSettings", () => getAdminSettings(), "apiGet", [API_PATHS.ADMIN.SETTINGS]],
    ["getAdminDiagnostics", () => getAdminDiagnostics(), "apiGet", [API_PATHS.ADMIN.DIAGNOSTICS]],
    ["updateAdminSettings", () => updateAdminSettings({ "a.b": "1" }),
      "apiPut", [API_PATHS.ADMIN.SETTINGS, { settings: { "a.b": "1" } }]],
  ] as const)("%s", async (_name, call, verb, args) => {
    vi.mocked(apiClient[verb]).mockResolvedValue({} as never);

    await call();

    expect(apiClient[verb]).toHaveBeenCalledWith(...args);
  });
});

describe("admin-api — getBreakGlassSessionStatus", () => {
  const session = {
    sessionId: "abc",
    tenantSlug: "acme",
    createdAt: "2026-04-18T12:00:00Z",
    expiresAt: "2026-04-18T13:00:00Z",
    absoluteExpiresAt: "2026-04-18T20:00:00Z",
  };

  it("returns the session for the tenant", async () => {
    vi.mocked(apiClient.apiGet).mockResolvedValue(session);

    expect(await getBreakGlassSessionStatus("acme")).toEqual(session);
    expect(apiClient.apiGet).toHaveBeenCalledWith(API_PATHS.ADMIN.breakGlassSession("acme"));
  });

  it("returns null when there is no active session (404)", async () => {
    vi.mocked(apiClient.apiGet).mockRejectedValue(new ApiError("No session", 404, "break_glass_expired"));

    expect(await getBreakGlassSessionStatus("acme")).toBeNull();
  });

  it("rethrows a server error instead of reporting no session", async () => {
    vi.mocked(apiClient.apiGet).mockRejectedValue(new ApiError("Boom", 500));

    await expect(getBreakGlassSessionStatus("acme")).rejects.toMatchObject({ status: 500 });
  });
});
