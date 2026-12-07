import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as DownscaleImage from '@foundation/src/lib/images/downscale-image';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithQuery } from '@foundation/src/test-utils';
import { machineResourceType } from '@foundation/src/test-utils/resource-fixtures';
import { useCanEdit } from '@foundation/src/hooks/usePermissions';
import { downscaleImage } from '@foundation/src/lib/images/downscale-image';
import {
  deleteResourcePhoto,
  getResourcePhotoDataUrl,
  uploadResourcePhoto,
} from '@foundation/src/lib/api/resource-photo-api';
import type { ResourceInfo } from '@foundation/src/lib/api/resources-api';
import { ResourcePhotoSection } from './ResourcePhotoSection';

vi.mock('@foundation/src/hooks/usePermissions', () => ({ useCanEdit: vi.fn() }));
vi.mock('@foundation/src/lib/api/resource-photo-api', () => ({
  uploadResourcePhoto: vi.fn(),
  deleteResourcePhoto: vi.fn(),
  getResourcePhotoDataUrl: vi.fn(),
}));
// jsdom has no canvas; the scaling has its own contract and is stubbed here.
vi.mock('@foundation/src/lib/images/downscale-image', async (importOriginal) => ({
  ...(await importOriginal<typeof DownscaleImage>()),
  downscaleImage: vi.fn(),
}));

const drill = { id: 'r-1', name: 'Drill', resourceTypeKey: 'machine', isActive: true } as ResourceInfo;
const scaled = { blob: new Blob(['scaled']), fileName: 'me.jpg' };

function renderSection(resource: ResourceInfo = drill) {
  return renderWithQuery(<ResourcePhotoSection resource={resource} resourceType={machineResourceType} />);
}

describe('ResourcePhotoSection', () => {
  beforeEach(() => {
    vi.mocked(useCanEdit).mockReturnValue(true);
    vi.mocked(downscaleImage).mockResolvedValue(scaled);
    vi.mocked(uploadResourcePhoto).mockResolvedValue({
      assetId: 'a-1', fileName: 'me.jpg', mimeType: 'image/jpeg', fileSizeBytes: 6,
      checksumSha256: 'abc', widthPx: 512, heightPx: 384, uploadedAt: '2026-12-06T00:00:00Z',
    });
    vi.mocked(deleteResourcePhoto).mockResolvedValue(undefined);
    vi.mocked(getResourcePhotoDataUrl).mockResolvedValue('data:image/jpeg;base64,AAAA');
  });

  it('scales the chosen picture down, uploads it and shows it', async () => {
    const user = userEvent.setup();
    renderSection();
    expect(screen.getByRole('button', { name: 'Upload photo' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();

    const file = new File(['raw'], 'IMG_0001.HEIC.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByLabelText('Choose a photo'), file);

    await waitFor(() => expect(uploadResourcePhoto).toHaveBeenCalledWith('r-1', scaled.blob, 'me.jpg'));
    expect(downscaleImage).toHaveBeenCalledWith(file);
    expect(await screen.findByRole('button', { name: 'Replace photo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    await waitFor(() => expect(getResourcePhotoDataUrl).toHaveBeenCalledWith('r-1', 'abc'));
  });

  it('removes the photo and goes back to offering an upload', async () => {
    const user = userEvent.setup();
    renderSection({ ...drill, photoChecksum: 'abc' });
    expect(screen.getByRole('button', { name: 'Replace photo' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(deleteResourcePhoto).toHaveBeenCalledWith('r-1'));
    expect(await screen.findByRole('button', { name: 'Upload photo' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('shows why an upload failed and keeps the previous state', async () => {
    const user = userEvent.setup();
    vi.mocked(downscaleImage).mockRejectedValue(new Error('This picture format is not supported by your browser.'));
    renderSection();

    await user.upload(screen.getByLabelText('Choose a photo'), new File(['x'], 'a.heic', { type: 'image/heic' }));

    expect(await screen.findByText('This picture format is not supported by your browser.')).toBeInTheDocument();
    expect(uploadResourcePhoto).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Upload photo' })).toBeInTheDocument();
  });

  it('renders nothing for a reader when there is no photo', () => {
    vi.mocked(useCanEdit).mockReturnValue(false);
    const { container } = renderSection();
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a reader the photo but no buttons', async () => {
    vi.mocked(useCanEdit).mockReturnValue(false);
    const { container } = renderSection({ ...drill, photoChecksum: 'abc' });

    await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('src', 'data:image/jpeg;base64,AAAA'));
    expect(screen.queryByRole('button')).toBeNull();
  });
});
