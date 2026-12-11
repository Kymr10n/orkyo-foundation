import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import * as resourcesApi from '@foundation/src/lib/api/resources-api';
import { createTestQueryClient } from '@foundation/src/test-utils';
import { useMyResource } from './useMyResource';

vi.mock('@foundation/src/lib/api/resources-api');

describe('useMyResource', () => {
  it('resolves the linked resource, and null when there is none', async () => {
    vi.mocked(resourcesApi.getMyResource).mockResolvedValue(null);
    const { wrapper } = createTestQueryClient();
    const { result } = renderHook(() => useMyResource(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it('does not fetch while disabled', () => {
    const { wrapper } = createTestQueryClient();
    renderHook(() => useMyResource(false), { wrapper });

    expect(resourcesApi.getMyResource).not.toHaveBeenCalled();
  });
});
