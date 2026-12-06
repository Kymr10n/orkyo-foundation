import { apiDelete, apiRawFetch, buildUrl } from '../core/api-client';
import { API_PATHS } from '../core/api-paths';
import { uploadWithProgress } from '../core/upload';

export interface ResourcePhotoMetadata {
  assetId: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  checksumSha256: string;
  widthPx: number;
  heightPx: number;
  uploadedAt: string;
  uploadedByUserId?: string;
}

interface UploadResourcePhotoResponse {
  success: boolean;
  metadata: ResourcePhotoMetadata;
}

/** Stores the picture as the resource's photo, replacing the previous one. */
export async function uploadResourcePhoto(
  resourceId: string,
  file: Blob,
  fileName: string,
): Promise<ResourcePhotoMetadata> {
  const formData = new FormData();
  formData.append('file', file, fileName);
  const response = await uploadWithProgress<UploadResourcePhotoResponse>(
    buildUrl(API_PATHS.resourcePhoto(resourceId)), formData);
  return response.metadata;
}

/**
 * The photo as a data URL. Fetched rather than linked: an `<img src>` cannot carry the session,
 * and a data URL needs no revoking. `checksum` rides along as a query parameter so a replaced
 * photo is a new URL to the browser cache, not a stale hit.
 */
export async function getResourcePhotoDataUrl(resourceId: string, checksum: string): Promise<string> {
  const response = await apiRawFetch(API_PATHS.resourcePhoto(resourceId), 'GET', {
    params: { v: checksum },
    cache: 'default',
  });
  const blob = await response.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Failed to read the photo'));
    reader.readAsDataURL(blob);
  });
}

export const deleteResourcePhoto = (resourceId: string) =>
  apiDelete(API_PATHS.resourcePhoto(resourceId));
