import { useMutation, useQuery } from "@tanstack/react-query";
import {
  deleteResourcePhoto,
  getResourcePhotoDataUrl,
  uploadResourcePhoto,
} from "@foundation/src/lib/api/resource-photo-api";
import { qk } from "@foundation/src/lib/api/query-keys";
import type { ResourceTypeInfo } from "@foundation/src/lib/api/resource-types-api";

/**
 * One resource's photo as a data URL, or undefined while it loads and when there is none.
 * Keyed on the checksum: the bytes behind one checksum never change, so they stay fresh for
 * as long as they are cached, and a replaced photo is a different key.
 */
export function useResourcePhotoDataUrl(resourceId: string, checksum: string | null | undefined) {
  return useQuery({
    queryKey: qk.resources.photo(resourceId, checksum ?? ""),
    queryFn: () => getResourcePhotoDataUrl(resourceId, checksum!),
    enabled: !!checksum,
    staleTime: Infinity,
    gcTime: 30 * 60 * 1000,
  });
}

interface UploadVariables {
  blob: Blob;
  fileName: string;
}

/** Stores a (scaled-down) picture as the photo; the list of the type refetches its checksums. */
export const useUploadResourcePhoto = (resourceId: string, resourceType: ResourceTypeInfo) =>
  useMutation({
    mutationFn: ({ blob, fileName }: UploadVariables) => uploadResourcePhoto(resourceId, blob, fileName),
    meta: {
      successMessage: "Photo saved",
      suppressErrorToast: true,
      invalidates: [qk.resources.byType(resourceType.key), qk.resources.allFlat()],
    },
  });

export const useDeleteResourcePhoto = (resourceId: string, resourceType: ResourceTypeInfo) =>
  useMutation({
    mutationFn: () => deleteResourcePhoto(resourceId),
    meta: {
      successMessage: "Photo removed",
      suppressErrorToast: true,
      invalidates: [qk.resources.byType(resourceType.key), qk.resources.allFlat()],
    },
  });
