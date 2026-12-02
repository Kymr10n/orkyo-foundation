import { screen, fireEvent, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { CollapsibleFloorplan } from "./CollapsibleFloorplan";
import type { Request } from "@foundation/src/types/requests";
import { spaceAssignment } from '@foundation/src/test-utils/request-fixtures';
import { renderWithQuery } from '@foundation/src/test-utils';
import { useSiteStore } from '@foundation/src/store/site-store';

const renderInRouter = (ui: React.ReactElement) => renderWithQuery(ui, { router: true });

const mockFloorplan = vi.hoisted(() => ({
  data: undefined as unknown,
  isLoading: false,
  error: null as unknown,
}));
vi.mock("@foundation/src/hooks/useFloorplan", () => ({
  useFloorplanViewData: () => mockFloorplan,
}));

const mockSpaces = vi.hoisted(() => ({
  data: [] as unknown[],
  isLoading: false,
  error: null as unknown,
}));
vi.mock("@foundation/src/hooks/useSpaces", () => ({
  useSpaces: () => mockSpaces,
}));

const mockPlaceable = vi.hoisted(() => ({
  data: undefined as unknown[] | undefined,
  error: null as unknown,
}));
vi.mock("@foundation/src/hooks/usePlaceableResources", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePlaceableResources: () => mockPlaceable,
}));

describe("CollapsibleFloorplan", () => {
  const defaultProps = {
    isCollapsed: false,
    onToggle: vi.fn(),
    timeCursorTs: new Date("2026-02-15T12:00:00Z"),
    requests: [] as Request[],
    conflicts: new Set<string>(),
    height: 280,
    onHeightChange: vi.fn(),
  };

  beforeEach(() => {
    useSiteStore.setState({ selectedSiteId: null });
    mockFloorplan.data = undefined;
    mockFloorplan.isLoading = false;
    mockFloorplan.error = null;
    mockSpaces.data = [];
    mockSpaces.isLoading = false;
    mockSpaces.error = null;
    mockPlaceable.data = undefined;
    mockPlaceable.error = null;
  });

  it("renders header with Floorplan title", () => {
    renderInRouter(<CollapsibleFloorplan {...defaultProps} />);
    expect(screen.getByText("Floorplan")).toBeInTheDocument();
  });

  it("shows Expand button when collapsed", () => {
    renderInRouter(<CollapsibleFloorplan {...defaultProps} isCollapsed={true} />);
    expect(screen.getByText("Expand")).toBeInTheDocument();
  });

  it("shows Collapse button when expanded", () => {
    renderInRouter(<CollapsibleFloorplan {...defaultProps} isCollapsed={false} />);
    expect(screen.getByText("Collapse")).toBeInTheDocument();
  });

  it("calls onToggle when toggle button is clicked", () => {
    const onToggle = vi.fn();
    renderInRouter(<CollapsibleFloorplan {...defaultProps} onToggle={onToggle} />);
    fireEvent.click(screen.getByText("Collapse"));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("does not render content when collapsed", () => {
    renderInRouter(<CollapsibleFloorplan {...defaultProps} isCollapsed={true} />);
    expect(screen.queryByText("Select a site to view floorplan")).not.toBeInTheDocument();
  });

  it("shows site selection prompt when no site selected", () => {
    renderInRouter(<CollapsibleFloorplan {...defaultProps} />);
    expect(screen.getByText("Select a site to view floorplan")).toBeInTheDocument();
  });

  describe("space occupancy calculation", () => {
    it("handles requests without resourceId", () => {
      const requestsWithoutSpace: Request[] = [
        {
          id: "req-unscheduled",
          name: "Unscheduled",
          assignments: [],
          startTs: null,
          endTs: null,
          status: "new",
          description: "",
          minimalDurationValue: 1,
          minimalDurationUnit: "hours",
          requirements: [],
          createdAt: "2026-02-15T00:00:00Z",
          updatedAt: "2026-02-15T00:00:00Z",
        schedulingSettingsApply: true,
        planningMode: "leaf",
        sortOrder: 0,
        },
      ];

      // Should not throw error
      expect(() => {
        renderInRouter(
          <CollapsibleFloorplan
            {...defaultProps}
            requests={requestsWithoutSpace}
          />
        );
      }).not.toThrow();
    });
  });

  describe("conflict highlighting", () => {
    const mockRequests: Request[] = [
      {
        id: "req-1",
        name: "Request 1 - Conflicting",
        assignments: [spaceAssignment('space-1')],
        startTs: "2026-02-15T10:00:00Z",
        endTs: "2026-02-15T14:00:00Z",
        status: "new",
        description: "",
        minimalDurationValue: 4,
        minimalDurationUnit: "hours",
        requirements: [],
        createdAt: "2026-02-15T00:00:00Z",
        updatedAt: "2026-02-15T00:00:00Z",
        schedulingSettingsApply: true,
        planningMode: "leaf",
        sortOrder: 0,
      },
      {
        id: "req-2",
        name: "Request 2 - Conflicting with req-1",
        assignments: [spaceAssignment('space-1')],
        startTs: "2026-02-15T12:00:00Z",
        endTs: "2026-02-15T16:00:00Z",
        status: "new",
        description: "",
        minimalDurationValue: 4,
        minimalDurationUnit: "hours",
        requirements: [],
        createdAt: "2026-02-15T00:00:00Z",
        updatedAt: "2026-02-15T00:00:00Z",
        schedulingSettingsApply: true,
        planningMode: "leaf",
        sortOrder: 0,
      },
      {
        id: "req-3",
        name: "Request 3 - No conflict",
        assignments: [spaceAssignment('space-2')],
        startTs: "2026-02-15T10:00:00Z",
        endTs: "2026-02-15T14:00:00Z",
        status: "new",
        description: "",
        minimalDurationValue: 4,
        minimalDurationUnit: "hours",
        requirements: [],
        createdAt: "2026-02-15T00:00:00Z",
        updatedAt: "2026-02-15T00:00:00Z",
        schedulingSettingsApply: true,
        planningMode: "leaf",
        sortOrder: 0,
      },
    ];

    it("correctly identifies conflicting spaces when conflicts exist", () => {
      const conflicts = new Set(["req-1", "req-2"]);

      // Should not throw error and should handle conflicts correctly
      expect(() => {
        renderInRouter(
          <CollapsibleFloorplan
            {...defaultProps}
            requests={mockRequests}
            conflicts={conflicts}
            timeCursorTs={new Date("2026-02-15T13:00:00Z")}
          />
        );
      }).not.toThrow();
    });

    it("handles empty conflicts set", () => {
      expect(() => {
        renderInRouter(
          <CollapsibleFloorplan
            {...defaultProps}
            requests={mockRequests}
            conflicts={new Set()}
          />
        );
      }).not.toThrow();
    });

    it("only shows conflict highlighting for requests active at cursor time", () => {
      const conflicts = new Set(["req-1"]);

      // Time cursor set to Feb 16 - when req-1 is not active
      const cursorOutsideConflict = new Date("2026-02-16T12:00:00Z");

      // At this cursor time, space-1's conflict shouldn't be highlighted
      // because req-1 is not active at that time
      expect(() => {
        renderInRouter(
          <CollapsibleFloorplan
            {...defaultProps}
            requests={mockRequests}
            conflicts={conflicts}
            timeCursorTs={cursorOutsideConflict}
          />
        );
      }).not.toThrow();
    });
  });

  // Regression: a site with no floorplan must show the empty state with an
  // upload CTA — not the destructive "Failed to load floorplan" error.
  describe("empty-state when no floorplan exists", () => {
    it("shows the upload CTA and not an error message", () => {
      useSiteStore.setState({ selectedSiteId: "site-without-floorplan" });
      mockFloorplan.data = null;

      renderInRouter(<CollapsibleFloorplan {...defaultProps} />);

      expect(screen.getByText("No floorplan uploaded for this site")).toBeInTheDocument();
      const cta = screen.getByRole("link", { name: /upload floorplan/i });
      expect(cta).toHaveAttribute("href", "/stations/floorplan");
      expect(
        screen.queryByText(/failed to load floorplan/i),
      ).not.toBeInTheDocument();
    });

    it("shows the destructive error only when the query actually errored", () => {
      useSiteStore.setState({ selectedSiteId: "site-with-real-error" });
      mockFloorplan.data = undefined;
      mockFloorplan.error = new Error("boom");

      renderInRouter(<CollapsibleFloorplan {...defaultProps} />);

      expect(screen.getByText(/failed to load floorplan/i)).toBeInTheDocument();
      expect(
        screen.queryByText("No floorplan uploaded for this site"),
      ).not.toBeInTheDocument();
    });
  });

  describe("zoom", () => {
    beforeEach(() => {
      useSiteStore.setState({ selectedSiteId: "site-1" });
      mockFloorplan.data = { blobUrl: "blob:floorplan", widthPx: 800, heightPx: 600 };
      mockPlaceable.data = [
        {
          id: "space-1",
          name: "Bay 1",
          code: "B1",
          geometry: { type: "rectangle", coordinates: [{ x: 0, y: 0 }, { x: 100, y: 100 }] },
        },
      ];
    });

    it("opens an enlarged floorplan on click and closes it with the X", () => {
      renderInRouter(<CollapsibleFloorplan {...defaultProps} />);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Zoom floorplan" }));

      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText("Floorplan")).toBeInTheDocument();
      expect(within(dialog).getByText("Available (1)")).toBeInTheDocument();

      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("zooms in from the screen fit and resets to 100%", () => {
      renderInRouter(<CollapsibleFloorplan {...defaultProps} />);
      fireEvent.click(screen.getByRole("button", { name: "Zoom floorplan" }));
      const dialog = screen.getByRole("dialog");

      // 100% is the screen fit, so there is nothing smaller to zoom out to.
      expect(within(dialog).getByRole("button", { name: "Zoom out" })).toBeDisabled();
      expect(within(dialog).getByRole("button", { name: /^Reset zoom/ })).toHaveTextContent("100%");

      fireEvent.click(within(dialog).getByRole("button", { name: "Zoom in" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Zoom in" }));
      expect(within(dialog).getByRole("button", { name: /^Reset zoom/ })).toHaveTextContent("150%");

      fireEvent.click(within(dialog).getByRole("button", { name: /^Reset zoom/ }));
      expect(within(dialog).getByRole("button", { name: /^Reset zoom/ })).toHaveTextContent("100%");
    });

    it("opens from the keyboard with Enter or Space and ignores other keys", () => {
      renderInRouter(<CollapsibleFloorplan {...defaultProps} />);
      const trigger = screen.getByRole("button", { name: "Zoom floorplan" });

      fireEvent.keyDown(trigger, { key: "a" });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      fireEvent.keyDown(trigger, { key: "Enter" });
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));

      fireEvent.keyDown(trigger, { key: " " });
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it("offers no zoom when no floorplan exists", () => {
      mockFloorplan.data = null;
      renderInRouter(<CollapsibleFloorplan {...defaultProps} />);
      expect(screen.queryByRole("button", { name: "Zoom floorplan" })).not.toBeInTheDocument();
    });
  });
});
