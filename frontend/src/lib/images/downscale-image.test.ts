import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downscaleImage } from "./downscale-image";

function stubBitmap(width: number, height: number) {
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", vi.fn(() => Promise.resolve({ width, height, close })));
  return close;
}

function stubCanvas(options: { context?: boolean; blob?: Blob | null } = {}) {
  const { context = true, blob = new Blob(["x"]) } = options;
  const drawImage = vi.fn();
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => (context ? { drawImage } : null),
    toBlob: vi.fn((cb: (b: Blob | null) => void, _type?: string) => cb(blob)),
  };
  vi.spyOn(document, "createElement").mockReturnValue(canvas as unknown as HTMLCanvasElement);
  return canvas;
}

describe("downscaleImage", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it("rejects when the browser cannot decode the file", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(() => Promise.reject(new Error("bad"))));
    await expect(downscaleImage(new File(["x"], "a.heic"))).rejects.toThrow("not supported");
  });

  it("passes a small picture that already fits through untouched", async () => {
    const close = stubBitmap(100, 80);
    const file = new File(["x"], "a.png", { type: "image/png" });
    const result = await downscaleImage(file);
    expect(result.blob).toBe(file);
    expect(result.fileName).toBe("a.png");
    expect(close).toHaveBeenCalled();
  });

  it("scales a large picture to the longer edge and re-encodes it as JPEG", async () => {
    stubBitmap(4000, 2000);
    const canvas = stubCanvas();
    const result = await downscaleImage(new File(["x"], "cam.heic.JPG", { type: "image/jpeg" }), 512);
    expect(canvas.width).toBe(512);
    expect(canvas.height).toBe(256);
    expect(canvas.toBlob.mock.calls[0][1]).toBe("image/jpeg");
    expect(result.fileName).toBe("cam.heic.jpg");
  });

  it("keeps PNG as PNG", async () => {
    stubBitmap(1000, 1000);
    const canvas = stubCanvas();
    const result = await downscaleImage(new File(["x"], "a.png", { type: "image/png" }));
    expect(canvas.toBlob.mock.calls[0][1]).toBe("image/png");
    expect(result.fileName).toBe("a.png");
  });

  it("falls back to a default stem for a nameless file", async () => {
    stubBitmap(1000, 1000);
    stubCanvas();
    const result = await downscaleImage(new File(["x"], ".jpg", { type: "image/jpeg" }));
    expect(result.fileName).toBe("photo.jpg");
  });

  it("fails and still closes the bitmap when there is no 2D context", async () => {
    const close = stubBitmap(1000, 1000);
    stubCanvas({ context: false });
    await expect(downscaleImage(new File(["x"], "a.jpg"))).rejects.toThrow("cannot scale");
    expect(close).toHaveBeenCalled();
  });

  it("fails when the canvas cannot encode", async () => {
    stubBitmap(1000, 1000);
    stubCanvas({ blob: null });
    await expect(downscaleImage(new File(["x"], "a.jpg"))).rejects.toThrow("could not be encoded");
  });
});
