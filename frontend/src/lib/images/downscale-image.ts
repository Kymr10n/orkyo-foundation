/** The longer edge of a resource photo after scaling. Thumbnails are a tenth of this. */
export const PHOTO_MAX_EDGE = 512;

/** Below this, a picture that already fits is sent as it is, so a PNG keeps its exact bytes. */
const PASS_THROUGH_BYTES = 300 * 1024;

export interface ScaledImage {
  blob: Blob;
  fileName: string;
}

/**
 * Scales a picture down in the browser so its longer edge is at most `maxEdge`, before it is
 * uploaded as a resource photo. A phone camera's 4000 px JPEG becomes a few tens of KB, which
 * is what a list of thumbnails can afford to fetch per row; the server's 2 MB cap is only the
 * backstop. PNG stays PNG (it may carry transparency); everything else is re-encoded as JPEG.
 * Rejects when the browser cannot decode the file — a HEIC from an iPhone, for instance.
 */
export async function downscaleImage(file: File, maxEdge = PHOTO_MAX_EDGE): Promise<ScaledImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This picture format is not supported by your browser.');
  }
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= PASS_THROUGH_BYTES) {
      return { blob: file, fileName: file.name };
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot scale the picture.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const keepPng = file.type === 'image/png';
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, keepPng ? 'image/png' : 'image/jpeg', 0.85),
    );
    if (!blob) throw new Error('The picture could not be encoded.');

    const stem = file.name.replace(/\.[^.]+$/, '') || 'photo';
    return { blob, fileName: `${stem}.${keepPng ? 'png' : 'jpg'}` };
  } finally {
    bitmap.close();
  }
}
