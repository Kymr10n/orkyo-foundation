import { useRef, useState } from 'react';
import { Button } from '@foundation/src/components/ui/button';
import { ErrorAlert } from '@foundation/src/components/ui/ErrorAlert';
import { useCanEdit } from '@foundation/src/hooks/usePermissions';
import { useDeleteResourcePhoto, useUploadResourcePhoto } from '@foundation/src/hooks/useResourcePhoto';
import { downscaleImage, PHOTO_MAX_EDGE } from '@foundation/src/lib/images/downscale-image';
import type { ResourceInfo } from '@foundation/src/lib/api/resources-api';
import type { ResourceTypeInfo } from '@foundation/src/lib/api/resource-types-api';
import { ResourceAvatar } from './ResourceAvatar';
import { resourceTypeIcon } from './resource-type-icon';

interface ResourcePhotoSectionProps {
  resource: ResourceInfo;
  resourceType: ResourceTypeInfo;
}

/**
 * The photo of one resource, inside its edit dialog: the picture, and for editors the buttons
 * to upload, replace or remove it. Every button is `type="button"` — the section sits inside
 * the dialog's form. The photo is saved the moment it is chosen, independent of the form's
 * Save: it is an asset of the resource, not a field of it.
 */
export function ResourcePhotoSection({ resource, resourceType }: ResourcePhotoSectionProps) {
  const canEdit = useCanEdit();
  // Tracked here rather than read from the prop: the row the dialog was opened from only
  // refreshes once the list refetches, and the preview must follow the upload at once.
  const [checksum, setChecksum] = useState<string | null>(resource.photoChecksum ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const upload = useUploadResourcePhoto(resource.id, resourceType);
  const remove = useDeleteResourcePhoto(resource.id, resourceType);

  const handleFile = async (file: File) => {
    setError(null);
    setBusy(true);
    try {
      const scaled = await downscaleImage(file);
      const metadata = await upload.mutateAsync(scaled);
      setChecksum(metadata.checksumSha256);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The photo could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setError(null);
    setBusy(true);
    try {
      await remove.mutateAsync();
      setChecksum(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The photo could not be removed.');
    } finally {
      setBusy(false);
    }
  };

  // A reader with nothing to look at gets no empty frame.
  if (!canEdit && !checksum) return null;

  return (
    <div className="flex items-center gap-4">
      <ResourceAvatar
        resourceId={resource.id}
        photoChecksum={checksum}
        icon={resourceTypeIcon(resourceType.icon)}
        size="lg"
      />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm font-medium">Photo</p>
        {canEdit && (
          <>
            <div className="flex flex-wrap gap-2">
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                className="sr-only"
                aria-label="Choose a photo"
                tabIndex={-1}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  // Reset so choosing the same file again fires change again.
                  e.target.value = '';
                  if (file) void handleFile(file);
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
              >
                {checksum ? 'Replace photo' : 'Upload photo'}
              </Button>
              {checksum && (
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void handleRemove()}>
                  Remove
                </Button>
              )}
            </div>
            <p className="text-muted-foreground text-xs">
              JPEG, PNG, WebP or GIF. The picture is scaled down to {PHOTO_MAX_EDGE} px before it is
              uploaded.
            </p>
          </>
        )}
        {error && <ErrorAlert message={error} />}
      </div>
    </div>
  );
}
