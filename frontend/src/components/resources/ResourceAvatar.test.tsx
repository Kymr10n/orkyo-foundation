import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { Wrench } from 'lucide-react';
import { renderWithQuery } from '@foundation/src/test-utils';
import { getResourcePhotoDataUrl } from '@foundation/src/lib/api/resource-photo-api';
import { ResourceAvatar } from './ResourceAvatar';

vi.mock('@foundation/src/lib/api/resource-photo-api', () => ({
  getResourcePhotoDataUrl: vi.fn(),
}));

describe('ResourceAvatar', () => {
  beforeEach(() => {
    vi.mocked(getResourcePhotoDataUrl).mockReset();
    vi.mocked(getResourcePhotoDataUrl).mockResolvedValue('data:image/png;base64,AAAA');
  });

  it('shows the type icon when the resource has no photo, without asking for one', () => {
    const { container } = renderWithQuery(<ResourceAvatar resourceId="r-1" photoChecksum={null} icon={Wrench} />);

    expect(container.querySelector('svg')).toHaveClass('lucide-wrench');
    expect(container.querySelector('img')).toBeNull();
    expect(getResourcePhotoDataUrl).not.toHaveBeenCalled();
  });

  it('shows the photo once it has loaded, fetched under its checksum', async () => {
    const { container } = renderWithQuery(<ResourceAvatar resourceId="r-1" photoChecksum="abc" icon={Wrench} />);

    // The icon stands in while the bytes are on their way.
    expect(container.querySelector('svg')).toHaveClass('lucide-wrench');
    await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('src', 'data:image/png;base64,AAAA'));
    expect(getResourcePhotoDataUrl).toHaveBeenCalledWith('r-1', 'abc');
    expect(screen.queryByRole('img')).toBeNull(); // decorative: alt="" keeps it out of the accessibility tree
  });
});
