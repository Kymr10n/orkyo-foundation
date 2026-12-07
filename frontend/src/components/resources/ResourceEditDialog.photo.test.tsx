import { describe, expect, it, vi } from 'vitest';
import type * as CustomFieldsApi from '@foundation/src/lib/api/resource-custom-fields-api';
import { render, screen } from '@testing-library/react';
import { createTestQueryClient } from '@foundation/src/test-utils';
import { machineResourceType } from '@foundation/src/test-utils/resource-fixtures';
import type { ResourceInfo } from '@foundation/src/lib/api/resources-api';
import { ResourceEditDialog } from './ResourceEditDialog';

vi.mock('@foundation/src/lib/api/resources-api', () => ({ createResource: vi.fn(), updateResource: vi.fn() }));
vi.mock('@foundation/src/lib/api/resource-custom-fields-api', async (importOriginal) => ({
  ...(await importOriginal<typeof CustomFieldsApi>()),
  getResourceCustomFields: vi.fn().mockResolvedValue([]),
}));
vi.mock('@foundation/src/hooks/useSites', () => ({ useSites: () => ({ data: [] }), useIsMultiSite: () => false }));
// The section has its own suite; here only whether the dialog mounts it matters.
vi.mock('./ResourcePhotoSection', () => ({
  ResourcePhotoSection: ({ resource }: { resource: ResourceInfo }) => (
    <div data-testid="photo" data-resource-id={resource.id} />
  ),
}));

const drill = { id: 'r-1', name: 'Drill', resourceTypeKey: 'machine', isActive: true } as ResourceInfo;

function renderDialog(photosEnabled: boolean, resource: ResourceInfo | null) {
  const { wrapper: Wrapper } = createTestQueryClient({ feedback: true });
  return render(
    <Wrapper>
      <ResourceEditDialog
        resourceType={{ ...machineResourceType, photosEnabled }}
        resource={resource}
        open
        onOpenChange={() => {}}
      />
    </Wrapper>,
  );
}

describe('ResourceEditDialog photo', () => {
  it('shows the photo section of an existing resource when its type carries photos', () => {
    renderDialog(true, drill);

    expect(screen.getByTestId('photo')).toHaveAttribute('data-resource-id', 'r-1');
  });

  it('hides it when the type has photos off', () => {
    renderDialog(false, drill);

    expect(screen.queryByTestId('photo')).not.toBeInTheDocument();
  });

  it('hides it while creating, before there is a resource to attach a photo to', () => {
    renderDialog(true, null);

    expect(screen.queryByTestId('photo')).not.toBeInTheDocument();
  });
});
