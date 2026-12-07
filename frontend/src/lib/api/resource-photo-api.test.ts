import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteResourcePhoto,
  getResourcePhotoDataUrl,
  uploadResourcePhoto,
} from "./resource-photo-api";

vi.mock("../core/upload", () => ({ uploadWithProgress: vi.fn() }));
vi.mock("../core/api-paths", () => ({
  API_PATHS: { resourcePhoto: (id: string) => `/api/resources/${id}/photo` },
}));
vi.mock("../core/api-client", () => ({
  apiDelete: vi.fn(() => Promise.resolve()),
  apiRawFetch: vi.fn(),
  buildUrl: (path: string) => `http://localhost:5000${path}`,
}));

describe("resource-photo-api", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("uploads the blob as a form and resolves with the metadata", async () => {
    const { uploadWithProgress } = await import("../core/upload");
    const metadata = { assetId: "a1", fileName: "me.jpg" };
    vi.mocked(uploadWithProgress).mockResolvedValue({ success: true, metadata });

    const blob = new Blob(["x"], { type: "image/jpeg" });
    await expect(uploadResourcePhoto("r1", blob, "me.jpg")).resolves.toEqual(metadata);

    const [url, body] = vi.mocked(uploadWithProgress).mock.calls[0];
    expect(url).toBe("http://localhost:5000/api/resources/r1/photo");
    expect((body as FormData).get("file")).toBeInstanceOf(Blob);
  });

  it("fetches the photo with the checksum as a cache key and returns a data URL", async () => {
    const { apiRawFetch } = await import("../core/api-client");
    vi.mocked(apiRawFetch).mockResolvedValue({
      blob: () => Promise.resolve(new Blob(["abc"], { type: "image/png" })),
    } as unknown as Response);

    const url = await getResourcePhotoDataUrl("r1", "sum");

    expect(url).toMatch(/^data:image\/png;base64,/);
    expect(apiRawFetch).toHaveBeenCalledWith("/api/resources/r1/photo", "GET", {
      params: { v: "sum" },
      cache: "default",
    });
  });

  it("rejects when the blob cannot be read", async () => {
    const { apiRawFetch } = await import("../core/api-client");
    vi.mocked(apiRawFetch).mockResolvedValue({
      blob: () => Promise.resolve(new Blob(["abc"])),
    } as unknown as Response);
    vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (this: FileReader) {
      this.onerror?.(new ProgressEvent("error") as ProgressEvent<FileReader>);
    });

    await expect(getResourcePhotoDataUrl("r1", "sum")).rejects.toThrow("Failed to read the photo");
    vi.restoreAllMocks();
  });

  it("deletes the photo", async () => {
    const { apiDelete } = await import("../core/api-client");
    await deleteResourcePhoto("r1");
    expect(apiDelete).toHaveBeenCalledWith("/api/resources/r1/photo");
  });
});
