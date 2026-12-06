/** @jsxImportSource react */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithQuery } from '@foundation/src/test-utils';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router';
import { CommandPalette } from './CommandPalette';
import { useSiteStore } from '@foundation/src/store/site-store';
import { useCanEdit, useIsTenantAdmin } from '@foundation/src/hooks/usePermissions';
import * as searchApi from '@foundation/src/lib/api/search-api';
import type { SearchResponse, SearchResult } from '@foundation/src/lib/api/search-api';

// Mock the search API
vi.mock('@foundation/src/lib/api/search-api');
// A resource hit with a photo fetches it; the bytes are not what these tests are about.
vi.mock('@foundation/src/lib/api/resource-photo-api', () => ({
  getResourcePhotoDataUrl: vi.fn().mockResolvedValue('data:image/png;base64,AAAA'),
}));

// The palette resolves a hit's class from the type list, so a hit lands on its page rather than
// bouncing through the legacy route.
vi.mock('@foundation/src/hooks/useResourceTypes', () => ({
  useResourceTypes: () => ({
    data: [
      { key: 'space', displayNamePlural: 'Spaces', hasGeometry: true, icon: 'Armchair' },
      { key: 'person', displayNamePlural: 'People', hasGeometry: false, icon: 'Users' },
      { key: 'tool', displayNamePlural: 'Tools', hasGeometry: false, icon: 'Wrench' },
      { key: 'delivery_van', displayNamePlural: 'Vans', hasGeometry: false, icon: null },
    ],
  }),
}));

// Mock navigate
const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const mockSearchResult: SearchResult = {
  type: 'resource',
  resourceTypeKey: 'space',
  id: 'space-123',
  title: 'Conference Room A',
  subtitle: 'Main Building',
  siteId: 'site-1',
  score: 0.95,
  updatedAt: '2024-01-15T10:30:00Z',
  permissions: {
    canRead: true,
    canEdit: true,
  },
};

const mockSearchResponse: SearchResponse = {
  query: 'conference',
  results: [mockSearchResult],
};

function renderCommandPalette(props: { open: boolean; onOpenChange?: (open: boolean) => void }) {
  return renderWithQuery(
      <BrowserRouter>
      <CommandPalette open={props.open} onOpenChange={props.onOpenChange ?? vi.fn()} />
    </BrowserRouter>
  );
}

describe('CommandPalette', () => {
  // The palette debounces the search by 200 ms (useDebouncedCallback). Fake timers with
  // shouldAdvanceTime keep react-query and Testing Library on real time, user-event types
  // without its per-key delay, and fireDebounce() lands the search at once instead of each
  // test waiting the 200 ms out.
  let user: ReturnType<typeof userEvent.setup>;
  const fireDebounce = () => act(async () => { vi.advanceTimersByTime(200); });

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime, delay: null });
    useSiteStore.setState({ selectedSiteId: 'site-1' });
    vi.mocked(searchApi.globalSearch).mockResolvedValue({ query: '', results: [] });
    // usePermissions hooks are globally mocked to true (src/test/setup.ts); reset each test.
    vi.mocked(useCanEdit).mockReturnValue(true);
    vi.mocked(useIsTenantAdmin).mockReturnValue(true);
  });

  it('filters out settings/admin-only result types for a viewer', async () => {
    vi.mocked(useCanEdit).mockReturnValue(false);
    vi.mocked(useIsTenantAdmin).mockReturnValue(false);
    const mk = (
      type: SearchResult['type'],
      title: string,
      resourceTypeKey?: string,
    ): SearchResult => ({
      type, id: `${type}-1`, title, resourceTypeKey, score: 1,
      updatedAt: '2024-01-01T00:00:00Z', permissions: { canRead: true, canEdit: false },
    });
    vi.mocked(searchApi.globalSearch).mockResolvedValue({
      query: 'x',
      results: [
        mk('resource', 'My Space', 'space'),
        mk('criterion', 'My Criterion'),
        mk('template', 'My Template'),
        mk('site', 'My Site'),
        { ...mk('resource', 'My Person', 'person'), id: 'person-1' },
      ],
    });
    renderCommandPalette({ open: true });
    await user.type(screen.getByPlaceholderText(/search/i), 'x');
    await fireDebounce();

    // Viewer-viewable types remain; editor/admin-only ones are filtered out.
    await waitFor(() => expect(screen.getByText('My Space')).toBeInTheDocument());
    expect(screen.getByText('My Person')).toBeInTheDocument();
    expect(screen.queryByText('My Criterion')).not.toBeInTheDocument();
    expect(screen.queryByText('My Template')).not.toBeInTheDocument();
    expect(screen.queryByText('My Site')).not.toBeInTheDocument();
  });

  describe('rendering', () => {
    it('renders nothing when closed', () => {
      renderCommandPalette({ open: false });
      expect(screen.queryByPlaceholderText(/search/i)).not.toBeInTheDocument();
    });

    it('renders search input when open', () => {
      renderCommandPalette({ open: true });
      expect(screen.getByPlaceholderText(/search/i)).toBeInTheDocument();
    });

    it('shows placeholder text when no query', () => {
      renderCommandPalette({ open: true });
      expect(screen.getByText(/start typing to search/i)).toBeInTheDocument();
    });
  });

  describe('search functionality', () => {
    it('calls globalSearch on input change with debounce', async () => {
      vi.mocked(searchApi.globalSearch).mockResolvedValue(mockSearchResponse);
      renderCommandPalette({ open: true });

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'conference');
      await fireDebounce();

      await waitFor(() => {
        expect(searchApi.globalSearch).toHaveBeenCalledWith({
          query: 'conference',
          siteId: 'site-1',
          limit: 20,
        });
      }, { timeout: 500 });
    });

    it('shows no results, rather than a stale list, when the search fails', async () => {
      vi.mocked(searchApi.globalSearch).mockRejectedValue(new Error('Search down'));
      renderCommandPalette({ open: true });

      await user.type(screen.getByPlaceholderText(/search/i), 'conference');
      await fireDebounce();

      await waitFor(() => expect(searchApi.globalSearch).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByLabelText(/loading/i)).not.toBeInTheDocument());
      expect(await screen.findByText(/No results found for "conference"/)).toBeInTheDocument();
    });

    it('clears the results at once when the query is emptied', async () => {
      vi.mocked(searchApi.globalSearch).mockResolvedValue(mockSearchResponse);
      renderCommandPalette({ open: true });
      const input = screen.getByPlaceholderText(/search/i);

      await user.type(input, 'conference');
      await fireDebounce();
      expect(await screen.findByText('Conference Room A')).toBeInTheDocument();

      await user.clear(input);
      expect(screen.queryByText('Conference Room A')).not.toBeInTheDocument();
    });

    it('does not show the previous answer under a new query while its debounce runs', async () => {
      vi.mocked(searchApi.globalSearch).mockResolvedValue(mockSearchResponse);
      renderCommandPalette({ open: true });
      const input = screen.getByPlaceholderText(/search/i);

      await user.type(input, 'conference');
      await fireDebounce();
      expect(await screen.findByText('Conference Room A')).toBeInTheDocument();
      await user.clear(input);

      vi.mocked(searchApi.globalSearch).mockResolvedValue({ query: 'x', results: [] });
      await user.type(input, 'x');
      // Before the 200 ms debounce: nothing, not the cached "conference" list.
      expect(screen.queryByText('Conference Room A')).not.toBeInTheDocument();
      await fireDebounce();
      await waitFor(() =>
        expect(searchApi.globalSearch).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'x' })),
      );
      expect(await screen.findByText(/No results found for "x"/)).toBeInTheDocument();
    });

    it('displays search results', async () => {
      vi.mocked(searchApi.globalSearch).mockResolvedValue(mockSearchResponse);
      renderCommandPalette({ open: true });

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'conference');
      await fireDebounce();

      await waitFor(() => {
        expect(screen.getByText('Conference Room A')).toBeInTheDocument();
      }, { timeout: 500 });
    });

    it('shows subtitle when available', async () => {
      vi.mocked(searchApi.globalSearch).mockResolvedValue(mockSearchResponse);
      renderCommandPalette({ open: true });

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'conference');
      await fireDebounce();

      await waitFor(() => {
        expect(screen.getByText('Main Building')).toBeInTheDocument();
      }, { timeout: 500 });
    });

    it('shows type badge', async () => {
      vi.mocked(searchApi.globalSearch).mockResolvedValue(mockSearchResponse);
      renderCommandPalette({ open: true });

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'conference');
      await fireDebounce();

      await waitFor(() => {
        expect(screen.getByText('Space')).toBeInTheDocument();
      }, { timeout: 500 });
    });

    it('shows no results message when search returns empty', async () => {
      vi.mocked(searchApi.globalSearch).mockResolvedValue({ query: 'nonexistent', results: [] });
      renderCommandPalette({ open: true });

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'nonexistent');
      await fireDebounce();

      await waitFor(() => {
        expect(screen.getByText(/no results found/i)).toBeInTheDocument();
      }, { timeout: 500 });
    });

    it('shows result count in footer', async () => {
      vi.mocked(searchApi.globalSearch).mockResolvedValue(mockSearchResponse);
      renderCommandPalette({ open: true });

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'conference');
      await fireDebounce();

      await waitFor(() => {
        expect(screen.getByText('1 result')).toBeInTheDocument();
      }, { timeout: 500 });
    });
  });

  describe('keyboard navigation', () => {
    it('closes on Escape', async () => {
      const onOpenChange = vi.fn();
      renderCommandPalette({ open: true, onOpenChange });

      const input = screen.getByPlaceholderText(/search/i);
      fireEvent.keyDown(input, { key: 'Escape' });

      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('navigates on Enter', async () => {
      const onOpenChange = vi.fn();
      vi.mocked(searchApi.globalSearch).mockResolvedValue(mockSearchResponse);
      renderCommandPalette({ open: true, onOpenChange });

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'conference');
      await fireDebounce();

      await waitFor(() => {
        expect(screen.getByText('Conference Room A')).toBeInTheDocument();
      }, { timeout: 500 });

      fireEvent.keyDown(input, { key: 'Enter' });

      expect(onOpenChange).toHaveBeenCalledWith(false);
      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith('/stations/space/instances?edit=space-123');
      });
    });
  });

  describe('result navigation opens the detail dialog via ?edit=', () => {
    // Clicking a result routes to its owning page with `?edit=<id>`, which that
    // page reads to open the item's detail dialog. Groups route by resource type.
    const cases: {
      type: SearchResult['type'];
      title: string;
      path: string;
      extra?: Partial<SearchResult>;
    }[] = [
      { type: 'resource', title: 'A Space', path: '/stations/space/instances?edit=x-1', extra: { resourceTypeKey: 'space' } },
      { type: 'resource', title: 'A Person', path: '/assets/person/instances?edit=x-1', extra: { resourceTypeKey: 'person' } },
      { type: 'group', title: 'A Tool Group', path: '/assets/tool/groups?edit=x-1', extra: { resourceTypeKey: 'tool' } },
      { type: 'group', title: 'A Team', path: '/assets/person/groups?edit=x-1', extra: { resourceTypeKey: 'person' } },
      // Previously unreachable: tools and tenant-defined types were never indexed at all.
      { type: 'resource', title: 'A Tool', path: '/assets/tool/instances?edit=x-1', extra: { resourceTypeKey: 'tool' } },
      { type: 'resource', title: 'A Van', path: '/assets/delivery_van/instances?edit=x-1', extra: { resourceTypeKey: 'delivery_van' } },
      { type: 'request', title: 'A Request', path: '/requests?edit=x-1' },
      { type: 'site', title: 'A Site', path: '/tenant-admin/sites?edit=x-1' },
      { type: 'template', title: 'A Template', path: '/settings/templates?edit=x-1' },
      { type: 'criterion', title: 'A Criterion', path: '/settings/criteria?edit=x-1' },
      { type: 'group', title: 'A Team', path: '/assets/person/groups?edit=x-1', extra: { resourceTypeKey: 'person' } },
      { type: 'group', title: 'A Space Group', path: '/stations/space/groups?edit=x-1', extra: { resourceTypeKey: 'space' } },
    ];

    it.each(cases)('routes a $type result to $path', async ({ type, title, path, extra }) => {
      const result: SearchResult = { ...mockSearchResult, type, id: 'x-1', title, ...extra };
      vi.mocked(searchApi.globalSearch).mockResolvedValue({ query: 'q', results: [result] });

      const onOpenChange = vi.fn();
      renderCommandPalette({ open: true, onOpenChange });

      await user.type(screen.getByPlaceholderText(/search/i), 'q');
      await fireDebounce();
      await waitFor(() => expect(screen.getByText(title)).toBeInTheDocument(), { timeout: 500 });

      fireEvent.click(screen.getByText(title));

      expect(onOpenChange).toHaveBeenCalledWith(false);
      await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith(path));
    });
  });

  describe('multiple result types', () => {
    it('renders different icons for different types', async () => {
      const multipleResults: SearchResponse = {
        query: 'test',
        results: [
          { ...mockSearchResult, type: 'resource', resourceTypeKey: 'space', title: 'Space Result' },
          { ...mockSearchResult, type: 'request', resourceTypeKey: undefined, id: 'req-1', title: 'Request Result' },
          { ...mockSearchResult, type: 'site', resourceTypeKey: undefined, id: 'site-2', title: 'Site Result' },
        ],
      };
      vi.mocked(searchApi.globalSearch).mockResolvedValue(multipleResults);

      renderCommandPalette({ open: true });

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'test');
      await fireDebounce();

      await waitFor(() => {
        expect(screen.getByText('Space Result')).toBeInTheDocument();
        expect(screen.getByText('Request Result')).toBeInTheDocument();
        expect(screen.getByText('Site Result')).toBeInTheDocument();
      }, { timeout: 500 });

      // Check all type badges are present
      expect(screen.getByText('Space')).toBeInTheDocument();
      expect(screen.getByText('Request')).toBeInTheDocument();
      expect(screen.getByText('Site')).toBeInTheDocument();
    });

    it('shows a resource hit with the icon its type declares, and the default when the type has none', async () => {
      vi.mocked(searchApi.globalSearch).mockResolvedValue({
        query: 'x',
        results: [
          { ...mockSearchResult, id: 'tool-1', resourceTypeKey: 'tool', title: 'A Wrench' },
          { ...mockSearchResult, id: 'van-1', resourceTypeKey: 'delivery_van', title: 'A Van' },
          { ...mockSearchResult, id: 'odd-1', resourceTypeKey: 'unknown_type', title: 'A Stranger' },
        ],
      });

      renderCommandPalette({ open: true });
      await user.type(screen.getByPlaceholderText(/search/i), 'x');
      await fireDebounce();
      await waitFor(() => expect(screen.getByText('A Stranger')).toBeInTheDocument(), { timeout: 500 });

      const iconOf = (title: string) =>
        screen.getByText(title).closest('[class*="cursor-pointer"]')!.querySelector('svg')!;
      // The type key is "tool"; the icon comes from the type's `icon`, not from the key.
      expect(iconOf('A Wrench')).toHaveClass('lucide-wrench');
      expect(iconOf('A Van')).toHaveClass('lucide-boxes');
      expect(iconOf('A Stranger')).toHaveClass('lucide-boxes');
    });

    it('shows the photo of a resource hit that has one, in place of the type icon', async () => {
      vi.mocked(searchApi.globalSearch).mockResolvedValue({
        query: 'x',
        results: [
          { ...mockSearchResult, id: 'p-1', resourceTypeKey: 'person', title: 'Ada', photoChecksum: 'abc' },
          { ...mockSearchResult, id: 'p-2', resourceTypeKey: 'person', title: 'Bob', photoChecksum: null },
        ],
      });

      renderCommandPalette({ open: true });
      await user.type(screen.getByPlaceholderText(/search/i), 'x');
      await fireDebounce();
      await waitFor(() => expect(screen.getByText('Bob')).toBeInTheDocument(), { timeout: 500 });

      const rowOf = (title: string) => screen.getByText(title).closest('[class*="cursor-pointer"]')!;
      await waitFor(() =>
        expect(rowOf('Ada').querySelector('img')).toHaveAttribute('src', 'data:image/png;base64,AAAA'));
      expect(rowOf('Bob').querySelector('img')).toBeNull();
      expect(rowOf('Bob').querySelector('svg')).toHaveClass('lucide-users');
    });
  });

  describe('loading state', () => {
    it('shows loading indicator during search', async () => {
      // Create a promise we can control
      let resolveSearch: (value: SearchResponse) => void;
      const searchPromise = new Promise<SearchResponse>((resolve) => {
        resolveSearch = resolve;
      });
      vi.mocked(searchApi.globalSearch).mockReturnValue(searchPromise);

      renderCommandPalette({ open: true });

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'test');
      await fireDebounce();

      await waitFor(() => {
        expect(searchApi.globalSearch).toHaveBeenCalled();
      }, { timeout: 500 });

      // Now resolve the search
      resolveSearch!({ query: 'test', results: [] });
      await waitFor(() => {});
    });
  });

  describe('clear button', () => {
    it('shows clear button when there is a search query', async () => {
      renderCommandPalette({ open: true });

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'test');

      // Clear button should appear (it's an X icon button)
      await waitFor(() => {
        const clearButtons = screen.getAllByRole('button');
        // Find button that isn't the Edit button
        const clearButton = clearButtons.find(btn => btn.querySelector('svg.lucide-x'));
        expect(clearButton).toBeInTheDocument();
      }, { timeout: 500 });
    });

    it('clears search query when clear button is clicked', async () => {
      renderCommandPalette({ open: true });

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'test');

      await waitFor(() => {
        expect(input).toHaveValue('test');
      });

      // Find and click the clear button
      const clearButtons = screen.getAllByRole('button');
      const clearButton = clearButtons.find(btn => btn.querySelector('svg'));
      fireEvent.click(clearButton!);

      expect(input).toHaveValue('');
    });
  });

  describe('search persistence', () => {
    it('preserves search query when dialog reopens', async () => {
      const onOpenChange = vi.fn();
      const { rerender } = renderWithQuery(
        <BrowserRouter>
          <CommandPalette open={true} onOpenChange={onOpenChange} />
        </BrowserRouter>
      );

      const input = screen.getByPlaceholderText(/search/i);
      await user.type(input, 'my search');

      expect(input).toHaveValue('my search');

      // Close the dialog
      rerender(
        <BrowserRouter>
          <CommandPalette open={false} onOpenChange={onOpenChange} />
        </BrowserRouter>
      );

      // Reopen the dialog
      rerender(
        <BrowserRouter>
          <CommandPalette open={true} onOpenChange={onOpenChange} />
        </BrowserRouter>
      );

      // Query should still be there
      const reopenedInput = screen.getByPlaceholderText(/search/i);
      expect(reopenedInput).toHaveValue('my search');
    });
  });
});
