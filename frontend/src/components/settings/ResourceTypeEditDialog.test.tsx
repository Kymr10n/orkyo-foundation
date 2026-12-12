import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createTestQueryClient } from '@foundation/src/test-utils';
import { machineResourceType } from '@foundation/src/test-utils/resource-fixtures';
import { ResourceTypeEditDialog } from './ResourceTypeEditDialog';

const api = vi.hoisted(() => ({ createResourceType: vi.fn(), updateResourceType: vi.fn() }));
vi.mock('@foundation/src/lib/api/resource-types-api', () => api);

function renderDialog(resourceType = machineResourceType as typeof machineResourceType | null) {
  const { wrapper: Wrapper } = createTestQueryClient({ feedback: true });
  return render(
    <Wrapper>
      <ResourceTypeEditDialog resourceType={resourceType} open onOpenChange={vi.fn()} />
    </Wrapper>,
  );
}

describe('ResourceTypeEditDialog — QR codes flag', () => {
  it('saves the flag on an existing type', async () => {
    const user = userEvent.setup();
    api.updateResourceType.mockResolvedValue({ ...machineResourceType, scanCodesEnabled: true });
    renderDialog({ ...machineResourceType, scanCodesEnabled: false });

    const flag = screen.getByLabelText('Can have QR codes');
    expect(flag).not.toBeChecked();
    await user.click(flag);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(api.updateResourceType).toHaveBeenCalledWith(
        machineResourceType.id,
        expect.objectContaining({ scanCodesEnabled: true }),
      ),
    );
  });

  it('starts a new type with photos off and sends the flag when switched on', async () => {
    api.createResourceType.mockResolvedValue({ ...machineResourceType, photosEnabled: true });
    renderDialog(null);

    const user = userEvent.setup();
    const flag = screen.getByLabelText('Can have a photo');
    expect(flag).not.toBeChecked();
    await user.click(flag);
    await user.type(screen.getByLabelText('Name'), 'Camera');
    await user.type(screen.getByLabelText('Plural name'), 'Cameras');
    await user.clear(screen.getByLabelText('Key'));
    await user.type(screen.getByLabelText('Key'), 'camera');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(api.createResourceType).toHaveBeenCalledWith(expect.objectContaining({ photosEnabled: true })),
    );
  });

  it('starts a new type with QR codes on', async () => {
    const user = userEvent.setup();
    api.createResourceType.mockResolvedValue(machineResourceType);
    renderDialog(null);

    expect(screen.getByLabelText('Can have QR codes')).toBeChecked();
    await user.type(screen.getByLabelText('Name'), 'Forklift');
    await user.type(screen.getByLabelText('Plural name'), 'Forklifts');
    await user.clear(screen.getByLabelText('Key'));
    await user.type(screen.getByLabelText('Key'), 'forklift');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(api.createResourceType).toHaveBeenCalledWith(expect.objectContaining({ scanCodesEnabled: true })),
    );
  });
});

describe('ResourceTypeEditDialog — members are listed here', () => {
  it('is locked until the type has directory details on a mobile type, then sends the flag', async () => {
    const user = userEvent.setup();
    api.updateResourceType.mockResolvedValue({ ...machineResourceType, memberResourcesEnabled: true });
    renderDialog(machineResourceType);

    const flag = screen.getByLabelText('Members are listed here');
    expect(flag).toBeDisabled();
    expect(screen.getByText(/Needs directory details/)).toBeInTheDocument();

    await user.click(screen.getByLabelText('Has directory details'));
    expect(flag).toBeEnabled();
    await user.click(flag);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(api.updateResourceType).toHaveBeenCalledWith(
        machineResourceType.id,
        expect.objectContaining({ hasDirectoryProfile: true, memberResourcesEnabled: true }),
      ),
    );
  });

  it('switches off when directory details go away or the type becomes placeable', async () => {
    const user = userEvent.setup();
    renderDialog({ ...machineResourceType, hasDirectoryProfile: true, memberResourcesEnabled: true });

    const flag = screen.getByLabelText('Members are listed here');
    expect(flag).toBeChecked();

    await user.click(screen.getByLabelText('Can be placed on a floorplan'));
    expect(flag).not.toBeChecked();
    expect(flag).toBeDisabled();
  });
});

describe('ResourceTypeEditDialog — suggested key', () => {
  it('suggests a valid key for a name that starts with a digit', async () => {
    const user = userEvent.setup();
    renderDialog(null);

    await user.type(screen.getByLabelText('Name'), '3D Printer');

    // The server rule wants a leading letter; "3d_printer" would leave Save disabled.
    expect(screen.getByLabelText('Key')).toHaveValue('f_3d_printer');
  });
});
