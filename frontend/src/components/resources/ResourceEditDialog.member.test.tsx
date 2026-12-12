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

const drill = { id: 'r-1', name: 'Drill', resourceTypeKey: 'machine', isActive: true } as ResourceInfo;

function renderDialog(resource: ResourceInfo | null) {
  const { wrapper: Wrapper } = createTestQueryClient({ feedback: true });
  return render(
    <Wrapper>
      <ResourceEditDialog resourceType={machineResourceType} resource={resource} open onOpenChange={() => {}} />
    </Wrapper>,
  );
}

describe('ResourceEditDialog member badge', () => {
  it('shows the badge in the title of a resource linked to an account', () => {
    renderDialog({ ...drill, linkedUserId: 'user-1' });
    expect(screen.getByText('Member')).toHaveAttribute('title', 'Linked to a workspace account');
  });

  it('shows none for an unlinked or a new resource', () => {
    const { unmount } = renderDialog(drill);
    expect(screen.queryByText('Member')).toBeNull();
    unmount();
    renderDialog(null);
    expect(screen.queryByText('Member')).toBeNull();
  });
});
