/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import type * as ReactRouter from "react-router";

// The page navigates on two canvas callbacks; assert the destinations rather than the
// router's internal history. MemoryRouter still provides the rest of the routing context.
const mockNavigate = vi.hoisted(() => vi.fn());
vi.mock("react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof ReactRouter>()),
  useNavigate: () => mockNavigate,
}));
import { UtilizationPage } from "@foundation/src/pages/UtilizationPage";
import { useCanEdit } from "@foundation/src/hooks/usePermissions";
import { navigateCalendarPeriod } from "@foundation/src/lib/utils/time-navigation";
import { makeRequest, makeRequestFormData, spaceAssignment, makeAssignment } from "@foundation/src/test-utils/request-fixtures";
import { renderWithQuery, createTestQueryWrapper } from "@foundation/src/test-utils";
import { toast } from "sonner";
import { mockAuth } from "@foundation/src/test-utils/auth";
import { useSchedulerViewStore } from "@foundation/src/store/scheduler-view-store";
import { useLayoutStore } from "@foundation/src/store/layout-store";
import { useSiteStore } from "@foundation/src/store/site-store";
import { useSchedulerStore } from "@foundation/src/store/scheduler-store";

// --- Extractable mock fns for per-test control ---
const mockUseRequests = vi.fn((_?: any): any => ({ data: [], isLoading: false }));
const mockUseSpaces = vi.fn((_?: any): any => ({ data: [], isLoading: false }));
const mockUseBacklog = vi.fn((): any => ({ data: [], isLoading: false }));
const mockUseAutoScheduleAvailable = vi.fn((_?: any): any => false);
let capturedExportHandler: ((format: string) => Promise<void>) | null = null;
let capturedExportOffer: { label: string; description: string } | null = null;
const mockUseSchedulingSettings = vi.fn((_?: any): any => ({ data: null }));
const mockUseAvailabilityEvents = vi.fn((_?: any): any => ({ data: [] }));
// The caller's own resource — null until a test links one. The page asks only while a type
// carries "Members are listed here"; the `enabled` argument is asserted, so the fn records it.
const mockUseMyResource = vi.fn((_enabled?: boolean): any => ({ data: null, isLoading: false }));
vi.mock("@foundation/src/hooks/useMyResource", () => ({
  useMyResource: (enabled?: boolean) => mockUseMyResource(enabled),
}));

// Breakpoint — default desktop; flip per-test to exercise the phone Spaces layout.
let mockIsPhone = false;
vi.mock("@foundation/src/hooks/useBreakpoint", () => ({
  useBreakpoint: () => ({
    isPhone: mockIsPhone,
    isTablet: false,
    isDesktop: !mockIsPhone,
    device: mockIsPhone ? "phone" : "desktop",
  }),
}));

// Mock AuthContext — default: admin
let mockRole = "admin";
vi.mock("@foundation/src/contexts/AuthContext", () => ({
  useAuth: () => mockAuth({ role: mockRole }),
}));

// The stores are real; each test starts from their initial state plus the page's usual
// context (a selected site, a month scale, an anchor in the future so no snap moves it).
const FUTURE_ANCHOR = new Date("2099-01-15T00:00:00Z");
const initialViewState = useSchedulerViewStore.getState();
const initialLayoutState = useLayoutStore.getState();
const initialSiteState = useSiteStore.getState();
const initialSchedulerState = useSchedulerStore.getState();
const viewState = () => useSchedulerViewStore.getState();

// Mock hooks
vi.mock("@foundation/src/hooks/usePreferences", () => ({
  usePreferences: vi.fn(() => ({ data: null, isLoading: false })),
  useUpdatePreferences: vi.fn(() => ({ mutate: vi.fn() })),
}));

vi.mock("@foundation/src/hooks/useScheduling", () => ({
  useSchedulingSettings: (arg?: any) => mockUseSchedulingSettings(arg),
  useAvailabilityEvents: (arg?: any) => mockUseAvailabilityEvents(arg),
}));

vi.mock("@foundation/src/hooks/useSchedulingConflicts", () => ({
  useSchedulingConflicts: vi.fn(() => ({ conflictingRequestIds: new Set() })),
}));

vi.mock("@foundation/src/hooks/useConflictRegistry", () => ({
  useConflictRegistry: vi.fn(() => ({ conflictsByRequest: new Map() })),
}));

const mockPreviewMutateAsync = vi.fn(() => Promise.resolve({ fingerprint: "fp-1", assignments: [] }));
const mockApplyMutateAsync = vi.fn(() => Promise.resolve());
const mockScheduleMutate = vi.fn();
const mockScheduleMutateAsync = vi.fn(() => Promise.resolve());

vi.mock("@foundation/src/hooks/useAutoSchedule", () => ({
  useAutoScheduleAvailable: (arg?: any) => mockUseAutoScheduleAvailable(arg),
  usePreviewAutoSchedule: vi.fn(() => ({ mutateAsync: mockPreviewMutateAsync, isPending: false })),
  useApplyAutoSchedule: vi.fn(() => ({ mutateAsync: mockApplyMutateAsync, isPending: false })),
}));

vi.mock("@foundation/src/hooks/useUtilization", () => ({
  // The grid's bar feed; reuse the existing mock driver so test cases that set request data work.
  useScheduledRequests: (..._args: any[]) => mockUseRequests(),
  useBacklogRequests: () => mockUseBacklog(),
  useUpdateRequest: vi.fn(() => ({ mutate: vi.fn() })),
  useScheduleRequest: vi.fn(() => ({ mutate: mockScheduleMutate, mutateAsync: mockScheduleMutateAsync })),
}));

vi.mock("@foundation/src/hooks/usePlaceableResources", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePlaceableResources: (arg?: any) => mockUseSpaces(arg),
}));

vi.mock("@foundation/src/hooks/useImportExport", () => ({
  useExportHandler: vi.fn((_key: string, handler: any, offer: any) => {
    capturedExportHandler = handler;
    capturedExportOffer = offer;
  }),
  useCalendarFeedHandler: vi.fn(),
}));

// Mock API modules called by handlers
vi.mock("@foundation/src/lib/api/request-api", () => ({
  updateRequest: vi.fn(() => Promise.resolve()),
  createRequest: vi.fn(() => Promise.resolve()),
  moveRequest: vi.fn(() => Promise.resolve()),
}));

vi.mock("@foundation/src/lib/utils/export-handlers", () => ({
  exportUtilization: vi.fn(() => Promise.resolve()),
}));

vi.mock("@foundation/src/lib/api/space-capability-api", () => ({
  getSpaceCapabilities: vi.fn(() => Promise.resolve([])),
}));

// Capture DndContext.onDragEnd for handler testing
let capturedOnDragEnd: ((event: any) => void) | null = null;
vi.mock("@dnd-kit/core", () => ({
  DndContext: ({ children, onDragEnd }: any) => {
    capturedOnDragEnd = onDragEnd;
    return <div data-testid="dnd-context">{children}</div>;
  },
  DragOverlay: ({ children }: any) => <div data-testid="drag-overlay">{children}</div>,
  useDndMonitor: vi.fn(),
  MouseSensor: vi.fn(),
  TouchSensor: vi.fn(),
  KeyboardSensor: vi.fn(),
  pointerWithin: vi.fn(),
  useSensor: vi.fn(() => ({})),
  useSensors: vi.fn(() => []),
}));

// Mock heavy child components — capture callbacks for handler testing
vi.mock("@foundation/src/components/utilization/CollapsibleFloorplan", () => ({
  CollapsibleFloorplan: ({ onToggle }: any) => (
    <div data-testid="collapsible-floorplan">
      <button data-testid="toggle-floorplan" onClick={onToggle}>Toggle</button>
    </div>
  ),
}));

vi.mock("@foundation/src/components/utilization/SchedulerGrid", () => ({
  SchedulerGrid: ({ onRequestDoubleClick, onRequestResize, onTimeCursorClick, onEmptyCellClick, onRequestContextMenu, requests }: any) => (
    <div data-testid="scheduler-grid" data-request-names={(requests ?? []).map((r: any) => r.name).join(",")}>
      {onRequestContextMenu && (
        <button data-testid="context-request" onClick={() => onRequestContextMenu("r1", { x: 10, y: 20 })}>Context</button>
      )}
      {onRequestDoubleClick && <button data-testid="dblclick-request" onClick={() => onRequestDoubleClick("r1")}>DblClick</button>}
      {onRequestResize && <button data-testid="resize-request" onClick={() => onRequestResize("r1", "2024-01-15T10:00:00Z", "2024-01-15T12:00:00Z")}>Resize</button>}
      {onTimeCursorClick && <button data-testid="cursor-click" onClick={() => onTimeCursorClick(new Date("2024-06-01"))}>Cursor</button>}
      {onEmptyCellClick && (
        <button
          data-testid="empty-cell-click"
          onClick={() =>
            onEmptyCellClick(
              // resourceTypeKey is what the chooser filters the backlog by — a real grid row
              // always carries it, so the stub must too.
              { id: "space-1", code: "CRA", name: "Conference Room A", resourceTypeKey: "space" },
              { start: new Date("2026-06-22T00:00:00Z"), end: new Date("2026-06-23T00:00:00Z"), label: "22 Mon" },
            )
          }
        >
          EmptyCell
        </button>
      )}
    </div>
  ),
}));

vi.mock("@foundation/src/components/utilization/ResourceUtilizationGrid", () => ({
  ResourceUtilizationGrid: ({ resourceType, siteId, filter }: any) => (
    <div
      data-testid={`${resourceType.key}-utilization-grid`}
      data-site-id={siteId ?? ""}
      data-query={filter?.query ?? ""}
    />
  ),
}));

vi.mock("@foundation/src/components/utilization/ScaleSelect", () => ({
  ScaleSelect: () => <div data-testid="scale-select" />,
}));

vi.mock("@foundation/src/components/utilization/TimeNavigator", () => ({
  TimeNavigator: ({ onPrevious, onNext, onToday }: any) => (
    <div data-testid="time-navigator">
      <button data-testid="nav-prev" onClick={onPrevious}>Prev</button>
      <button data-testid="nav-next" onClick={onNext}>Next</button>
      <button data-testid="nav-today" onClick={onToday}>Today</button>
    </div>
  ),
}));

vi.mock("@foundation/src/components/utilization/AutoScheduleButton", () => ({
  AutoScheduleButton: ({ onClick, disabled }: any) => (
    <button data-testid="auto-schedule-btn" onClick={onClick} disabled={disabled}>Auto-Schedule</button>
  ),
}));

// hasGeometry is required on ResourceTypeInfo and drives which tab a type lands on, so it is set
// here rather than left undefined — this factory returns an untyped literal, so a missing field
// is not a compile error and silently reads as false.
const mockResourceType = (
  key: string, displayName: string, plural: string, isSystem = true, hasGeometry = false,
  memberResourcesEnabled = false,
) => ({
  id: `type-${key}`, key, displayName, displayNamePlural: plural, isSystem, isActive: true,
  hasGeometry, memberResourcesEnabled,
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
});
// Tabs are derived from the active types: placeable types share the scheduler tab, every other
// type gets a grid tab. `forklift` stands in for a tenant-defined type.
const DEFAULT_RESOURCE_TYPES = (): any => ({
  data: [
    mockResourceType("space", "Space", "Spaces", true, true),
    mockResourceType("person", "Person", "People"),
    mockResourceType("tool", "Tool", "Tools"),
    mockResourceType("forklift", "Forklift", "Forklifts", false),
  ],
  isSuccess: true,
});
const mockResourceTypes = vi.fn((): any => DEFAULT_RESOURCE_TYPES());
/** The default types with "Members are listed here" on People. */
const MEMBER_RESOURCE_TYPES = (): any => {
  const types = DEFAULT_RESOURCE_TYPES();
  return { ...types, data: types.data.map((t: any) => t.key === "person" ? { ...t, memberResourcesEnabled: true } : t) };
};
vi.mock("@foundation/src/hooks/useResourceTypes", () => ({
  useResourceTypes: (...args: unknown[]) => mockResourceTypes(...(args as [])),
}));

vi.mock("@foundation/src/components/utilization/AutoSchedulePreviewDialog", () => ({
  AutoSchedulePreviewDialog: ({ open, onApply, onClose, applyError }: any) => open ? (
    <div data-testid="preview-dialog">
      <button data-testid="apply-schedule" onClick={onApply}>Apply</button>
      <button data-testid="close-preview" onClick={onClose}>Close</button>
      {applyError && <div data-testid="apply-error">{applyError}</div>}
    </div>
  ) : null,
}));

vi.mock("@foundation/src/components/requests/RequestFormDialog", () => ({
  RequestFormDialog: ({ open, onSave, onOpenChange, scheduleSiteId, defaultResource }: any) => open ? (
    <div data-testid="request-form-dialog" data-schedule-site-id={scheduleSiteId ?? ""} data-default-resource={defaultResource ? `${defaultResource.typeKey}:${defaultResource.resourceId}` : ""}>
      <button data-testid="save-request" onClick={() => onSave(makeRequestFormData())}>Save</button>
      <button data-testid="close-form" onClick={() => onOpenChange(false)}>Close</button>
    </div>
  ) : null,
}));

let capturedOnSlotSelect: ((start: Date, end: Date) => void) | null = null;
let capturedOnEventClick: ((requestId: string) => void) | null = null;
let capturedOnEventMove: ((requestId: string, start: Date, end: Date) => void) | null = null;
let capturedOnDatesSet: ((start: Date) => void) | null = null;
let capturedCalendarEvents: any[] = [];
vi.mock("@foundation/src/components/utilization/RequestCalendar", () => ({
  RequestCalendar: ({ events, onSlotSelect, onEventClick, onEventMove, onDatesSet, extraFilters }: any) => {
    capturedCalendarEvents = events;
    capturedOnSlotSelect = onSlotSelect;
    capturedOnEventClick = onEventClick;
    capturedOnEventMove = onEventMove;
    capturedOnDatesSet = onDatesSet;
    return <div data-testid="request-calendar">{extraFilters}</div>;
  },
}));

let capturedOnScheduleExisting: ((req: any) => void) | null = null;
let capturedOnCreateNew: (() => void) | null = null;
let capturedChooserBacklog: any[] | null = null;
vi.mock("@foundation/src/components/utilization/ScheduleSlotDialog", () => ({
  ScheduleSlotDialog: ({ open, onScheduleExisting, onCreateNew, resourceName, backlog }: any) => {
    capturedOnScheduleExisting = onScheduleExisting;
    capturedOnCreateNew = onCreateNew;
    capturedChooserBacklog = backlog;
    return open ? <div data-testid="slot-chooser" data-resource-name={resourceName ?? ""} /> : null;
  },
}));

// The canvas is its own tested surface; the page tests only its wiring: which view is
// requested and whether the time controls follow it.
vi.mock("@foundation/src/components/requests/plan/SitePlanCanvas", () => ({
  SitePlanCanvas: ({
    view,
    onOpenRequest,
    onOpenGroupPlanner,
  }: {
    view: string;
    onOpenRequest: (id: string) => void;
    onOpenGroupPlanner: (id: string) => void;
  }) => (
    <div data-testid="site-plan-canvas-stub" data-view={view}>
      <button onClick={() => onOpenRequest("req-9")}>stub-open-request</button>
      <button onClick={() => onOpenGroupPlanner("grp-9")}>stub-open-planner</button>
    </div>
  ),
}));

// The scheduler tab is identified by its surface now, not by the space type key.
const createWrapper = (initialTab = "stations", types?: string, feedback = false, extraQuery = "") => {
  const QueryWrapper = createTestQueryWrapper({ feedback });
  return ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter initialEntries={[`/?tab=${initialTab}${types ? `&${initialTab === "stations" ? "stationTypes" : "assetTypes"}=${types}` : ""}${extraQuery}`]}>
      <QueryWrapper>{children}</QueryWrapper>
    </MemoryRouter>
  );
};

describe("UtilizationPage", () => {
  beforeEach(() => {
    mockRole = "admin";
    mockIsPhone = false;
    // useCanEdit is globally mocked to true (src/test/setup.ts); reset each test.
    vi.mocked(useCanEdit).mockReturnValue(true);
    mockUseRequests.mockReturnValue({ data: [], isLoading: false });
    mockUseSpaces.mockReturnValue({ data: [], isLoading: false });
    mockUseAutoScheduleAvailable.mockReturnValue(false);
    mockUseSchedulingSettings.mockReturnValue({ data: null });
    mockUseAvailabilityEvents.mockReturnValue({ data: [] });
    capturedExportHandler = null;
    capturedExportOffer = null;
    capturedOnDragEnd = null;
    capturedOnSlotSelect = null;
    capturedOnEventClick = null;
    capturedOnEventMove = null;
    capturedOnDatesSet = null;
    capturedCalendarEvents = [];
    capturedOnScheduleExisting = null;
    capturedOnCreateNew = null;
    capturedChooserBacklog = null;
    mockUseBacklog.mockReturnValue({ data: [], isLoading: false });
    useSchedulerViewStore.setState({
      ...initialViewState,
      scale: "month",
      anchorTs: FUTURE_ANCHOR,
      timeCursorTs: FUTURE_ANCHOR,
      spaceOrder: [],
    }, true);
    useLayoutStore.setState({ ...initialLayoutState, isFloorplanCollapsed: false }, true);
    useSiteStore.setState({ ...initialSiteState, selectedSiteId: "site-1" }, true);
    useSchedulerStore.setState(initialSchedulerState, true);
  });

  it("renders heading and toolbar controls", () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(screen.getByText("Utilization")).toBeInTheDocument();
    expect(screen.getByTestId("scale-select")).toBeInTheDocument();
    expect(screen.getByTestId("time-navigator")).toBeInTheDocument();
  });

  it("shows loading state when spaces are loading", () => {
    mockUseSpaces.mockReturnValue({ data: [], isLoading: true });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(screen.getByText("Loading requests…")).toBeInTheDocument();
    expect(screen.queryByTestId("scheduler-grid")).not.toBeInTheDocument();
  });

  it("shows loading state when requests are loading", () => {
    mockUseRequests.mockReturnValue({ data: [], isLoading: true });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    // Both the requests panel and the grid body show the loader while requests load.
    expect(screen.getAllByText("Loading requests…").length).toBeGreaterThan(0);
    expect(screen.queryByTestId("scheduler-grid")).not.toBeInTheDocument();
  });

  it("shows SchedulerGrid when data is loaded", () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(screen.getByTestId("scheduler-grid")).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
  });

  it("renders the floorplan above the grid", () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(screen.getByTestId("collapsible-floorplan")).toBeInTheDocument();
    expect(screen.getByTestId("scheduler-grid")).toBeInTheDocument();
  });

  it("on phones shows the Spaces grid without the floorplan", () => {
    mockIsPhone = true;
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    // Grid stays; the heavy floorplan canvas is dropped.
    expect(screen.getByTestId("scheduler-grid")).toBeInTheDocument();
    expect(screen.queryByTestId("collapsible-floorplan")).not.toBeInTheDocument();
    // Scale/nav controls live in the header's wrapping actions slot — exactly
    // once (guards against the old header + bespoke phone row double-render).
    expect(screen.getAllByTestId("scale-select")).toHaveLength(1);
    expect(screen.getAllByTestId("time-navigator")).toHaveLength(1);
  });

  it("shows Auto-Schedule button when available and user is admin", () => {
    mockUseAutoScheduleAvailable.mockReturnValue(true);
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(screen.getByTestId("auto-schedule-btn")).toBeInTheDocument();
  });

  it("hides Auto-Schedule button when feature is not available", () => {
    mockUseAutoScheduleAvailable.mockReturnValue(false);
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(screen.queryByTestId("auto-schedule-btn")).not.toBeInTheDocument();
  });

  it("hides Auto-Schedule button for viewer role", () => {
    mockUseAutoScheduleAvailable.mockReturnValue(true);
    vi.mocked(useCanEdit).mockReturnValue(false);
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(screen.queryByTestId("auto-schedule-btn")).not.toBeInTheDocument();
  });

  // --- Time navigation handlers ---

  it("steps back one period", () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);
    fireEvent.click(screen.getByTestId("nav-prev"));
    expect(viewState().anchorTs).toEqual(navigateCalendarPeriod(FUTURE_ANCHOR, "month", -1));
  });

  it("resets the anchor to today", () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);
    fireEvent.click(screen.getByTestId("nav-today"));
    expect(viewState().anchorTs.toDateString()).toBe(new Date().toDateString());
  });

  it("steps by a full period on every tab", () => {
    const CalWrapper = createWrapper("calendar");
    const { unmount } = render(<CalWrapper><UtilizationPage /></CalWrapper>);
    fireEvent.click(screen.getByTestId("nav-next"));
    expect(viewState().anchorTs).toEqual(navigateCalendarPeriod(FUTURE_ANCHOR, "month", 1));
    unmount();

    // The grids used to pan by a sub-period here (a week, on a month scale), which read as a
    // control that did not work. They now page like the calendar.
    act(() => useSchedulerViewStore.setState({ anchorTs: FUTURE_ANCHOR }));
    const GridWrapper = createWrapper("stations");
    render(<GridWrapper><UtilizationPage /></GridWrapper>);
    fireEvent.click(screen.getByTestId("nav-next"));
    expect(viewState().anchorTs).toEqual(navigateCalendarPeriod(FUTURE_ANCHOR, "month", 1));
  });

  // --- Stale-anchor reconcile (frozen default anchor drifts on a long-lived tab) ---
  // The store default is a `new Date()` frozen at module load; the effect snaps a *past-day* anchor to
  // today on open and whenever the tab regains focus/visibility, while preserving a future navigation.

  const STALE_ANCHOR = new Date("2024-01-15");
  const isToday = (d: Date) => d.toDateString() === new Date().toDateString();

  it("snaps a stale anchor to today on open", () => {
    useSchedulerViewStore.setState({ anchorTs: STALE_ANCHOR, timeCursorTs: STALE_ANCHOR });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);
    expect(isToday(viewState().anchorTs)).toBe(true);
    expect(isToday(viewState().timeCursorTs)).toBe(true);
  });

  it("re-snaps a stale anchor when the window regains focus", () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);
    act(() => useSchedulerViewStore.setState({ anchorTs: STALE_ANCHOR }));
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(isToday(viewState().anchorTs)).toBe(true);
  });

  it("re-snaps a stale anchor when the tab becomes visible", () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);
    act(() => useSchedulerViewStore.setState({ anchorTs: STALE_ANCHOR }));
    // jsdom defaults document.visibilityState to "visible".
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(isToday(viewState().anchorTs)).toBe(true);
  });

  it("preserves a current/future anchor (no snap on open or focus)", () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(viewState().anchorTs).toEqual(FUTURE_ANCHOR);
    expect(viewState().timeCursorTs).toEqual(FUTURE_ANCHOR);
  });

  // --- Floorplan toggle ---

  it("toggles floorplan collapsed state", () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);
    fireEvent.click(screen.getByTestId("toggle-floorplan"));
    expect(useLayoutStore.getState().isFloorplanCollapsed).toBe(true);
  });

  // --- Request click handlers ---

  it("opens the request dialog on click (the dialog itself decides edit vs. view)", async () => {
    mockUseRequests.mockReturnValue({ data: [{ id: "r1", name: "Task 1", resourceId: "s1" }], isLoading: false });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("dblclick-request"));
    await waitFor(() => {
      expect(screen.getByTestId("request-form-dialog")).toBeInTheDocument();
    });
  });

  // --- Create child ---

  // --- Resize ---

  it("calls scheduleMutation on resize", () => {
    mockUseRequests.mockReturnValue({
      data: [makeRequest({ id: "r1", name: "Task 1", assignments: [spaceAssignment("s1")], isScheduled: true })],
      isLoading: false,
    });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("resize-request"));
    expect(mockScheduleMutate).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: "r1" }),
      expect.any(Object),
    );
  });

  // --- Auto-schedule flow ---

  it("opens auto-schedule preview dialog on click", async () => {
    mockUseAutoScheduleAvailable.mockReturnValue(true);
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("auto-schedule-btn"));
    await waitFor(() => {
      expect(mockPreviewMutateAsync).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.getByTestId("preview-dialog")).toBeInTheDocument();
    });
  });

  it("solves for the filtered types, in preview and apply alike", async () => {
    // The filter names the types, so preview and apply cannot disagree about which set was
    // solved for.
    mockUseAutoScheduleAvailable.mockReturnValue(true);
    const Wrapper = createWrapper("assets", "tool");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("auto-schedule-btn"));
    await waitFor(() => {
      expect(mockPreviewMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ resourceTypeKeys: ["tool"] }),
      );
    });

    fireEvent.click(screen.getByTestId("apply-schedule"));
    await waitFor(() => {
      expect(mockApplyMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ request: expect.objectContaining({ resourceTypeKeys: ["tool"] }) }),
      );
    });
  });

  it("solves for every type when the filter names none", async () => {
    // One click fills a saw, a mill and a bench for the same part: with no filter the run
    // covers every type, and the backend decides which ones a request needs.
    mockUseAutoScheduleAvailable.mockReturnValue(true);
    const Wrapper = createWrapper("assets");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(screen.getByTestId("auto-schedule-btn")).not.toBeDisabled();
    fireEvent.click(screen.getByTestId("auto-schedule-btn"));
    await waitFor(() => {
      expect(mockPreviewMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ resourceTypeKeys: undefined }),
      );
    });
  });

  it("applies auto-schedule from preview dialog", async () => {
    mockUseAutoScheduleAvailable.mockReturnValue(true);
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("auto-schedule-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("preview-dialog")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("apply-schedule"));
    await waitFor(() => {
      expect(mockApplyMutateAsync).toHaveBeenCalled();
    });
  });

  it("closes auto-schedule preview dialog", async () => {
    mockUseAutoScheduleAvailable.mockReturnValue(true);
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("auto-schedule-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("preview-dialog")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("close-preview"));
    await waitFor(() => {
      expect(screen.queryByTestId("preview-dialog")).not.toBeInTheDocument();
    });
  });

  // --- Time cursor click ---

  it("updates time cursor on grid click", () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);
    fireEvent.click(screen.getByTestId("cursor-click"));
    expect(viewState().timeCursorTs).toEqual(new Date("2024-06-01"));
  });

  // --- Save request from edit dialog ---

  it("saves request from edit dialog", async () => {
    const { updateRequest } = await import("@foundation/src/lib/api/request-api");
    mockUseRequests.mockReturnValue({ data: [{ id: "r1", name: "Task 1", resourceId: "s1" }], isLoading: false });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    // Open edit dialog via click
    fireEvent.click(screen.getByTestId("dblclick-request"));
    await waitFor(() => {
      expect(screen.getByTestId("request-form-dialog")).toBeInTheDocument();
    });

    // Click save inside the dialog
    fireEvent.click(screen.getByTestId("save-request"));
    await waitFor(() => {
      // The fixture carries no version, so the save is unconditional (no If-Match).
      expect(vi.mocked(updateRequest)).toHaveBeenCalledWith("r1", expect.anything(), undefined);
    });
  });

  it("closes edit dialog via close button", async () => {
    mockUseRequests.mockReturnValue({ data: [{ id: "r1", name: "Task 1", resourceId: "s1" }], isLoading: false });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("dblclick-request"));
    await waitFor(() => {
      expect(screen.getByTestId("request-form-dialog")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("close-form"));
    await waitFor(() => {
      expect(screen.queryByTestId("request-form-dialog")).not.toBeInTheDocument();
    });
  });

  // --- Calendar slot scheduling: site binding ---

  it("hands the calendar's site to the schedule form so a site-neutral request is pre-scoped", async () => {
    // Regression: scheduling a request from the calendar must offer the calendar's
    // site to the form (which pre-selects it), else a site-neutral request has no
    // site and no space assignment and vanishes from the site-scoped feed.
    const Wrapper = createWrapper("calendar");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    // Open the empty-slot chooser, then pick an existing site-neutral request.
    capturedOnSlotSelect!(new Date("2026-06-20T09:00:00Z"), new Date("2026-06-20T10:00:00Z"));
    await waitFor(() => expect(screen.getByTestId("slot-chooser")).toBeInTheDocument());
    capturedOnScheduleExisting!({ id: "u-1", name: "Receive steel stock", planningMode: "leaf", siteId: null });

    await waitFor(() => expect(screen.getByTestId("request-form-dialog")).toBeInTheDocument());
    expect(screen.getByTestId("request-form-dialog")).toHaveAttribute("data-schedule-site-id", "site-1");
  });

  it("schedule-existing then save updates the request", async () => {
    const { updateRequest } = await import("@foundation/src/lib/api/request-api");
    const Wrapper = createWrapper("calendar");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    capturedOnSlotSelect!(new Date("2026-06-20T09:00:00Z"), new Date("2026-06-20T10:00:00Z"));
    await waitFor(() => expect(screen.getByTestId("slot-chooser")).toBeInTheDocument());
    capturedOnScheduleExisting!({ id: "u-1", name: "Existing", planningMode: "leaf", siteId: null });
    await waitFor(() => expect(screen.getByTestId("request-form-dialog")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("save-request"));
    await waitFor(() => expect(updateRequest).toHaveBeenCalled());
    expect(screen.queryByTestId("request-form-dialog")).not.toBeInTheDocument();
  });

  it("toasts a calendar save as the Requests page does", async () => {
    // The calendar used to call the API itself and saved silently.
    const Wrapper = createWrapper("calendar", undefined, true);
    render(<Wrapper><UtilizationPage /></Wrapper>);

    capturedOnSlotSelect!(new Date("2026-06-20T09:00:00Z"), new Date("2026-06-20T10:00:00Z"));
    await waitFor(() => expect(screen.getByTestId("slot-chooser")).toBeInTheDocument());
    capturedOnScheduleExisting!({ id: "u-1", name: "Existing", planningMode: "leaf", siteId: null });
    await waitFor(() => expect(screen.getByTestId("request-form-dialog")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("save-request"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Request updated"));
  });

  // --- Spaces-grid empty-cell scheduling ---

  it("opens the chooser with the space's name and a type-filtered backlog on a grid cell click", async () => {
    mockUseBacklog.mockReturnValue({
      data: [
        { id: "u-1", name: "Space job", targetResourceTypeKeys: ["space"] },
        { id: "u-2", name: "Person-only job", targetResourceTypeKeys: ["person"] },
      ],
      isLoading: false,
    });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("empty-cell-click"));
    await waitFor(() => expect(screen.getByTestId("slot-chooser")).toBeInTheDocument());
    expect(screen.getByTestId("slot-chooser")).toHaveAttribute("data-resource-name", "CRA");
    expect(capturedChooserBacklog?.map((r) => r.id)).toEqual(["u-1"]);
  });

  it("schedules an existing request straight onto the clicked space and cell start", async () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("empty-cell-click"));
    await waitFor(() => expect(screen.getByTestId("slot-chooser")).toBeInTheDocument());
    capturedOnScheduleExisting!({ id: "u-1", name: "Space job", durationMin: 120 });

    await waitFor(() => expect(mockScheduleMutateAsync).toHaveBeenCalledWith({
      requestId: "u-1",
      data: {
        resourceId: "space-1",
        startTs: "2026-06-22T00:00:00.000Z",
        endTs: "2026-06-22T02:00:00.000Z",
      },
    }));
    // Straight scheduling — no edit form detour.
    expect(screen.queryByTestId("request-form-dialog")).not.toBeInTheDocument();
  });

  it("create-new from a grid cell pre-selects the clicked space in the form", async () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("empty-cell-click"));
    await waitFor(() => expect(screen.getByTestId("slot-chooser")).toBeInTheDocument());
    capturedOnCreateNew!();

    await waitFor(() => expect(screen.getByTestId("request-form-dialog")).toBeInTheDocument());
    expect(screen.getByTestId("request-form-dialog")).toHaveAttribute("data-default-resource", "space:space-1");
  });

  it("create-new from a slot then save creates a request", async () => {
    const { createRequest } = await import("@foundation/src/lib/api/request-api");
    const Wrapper = createWrapper("calendar");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    capturedOnSlotSelect!(new Date("2026-06-20T09:00:00Z"), new Date("2026-06-20T10:00:00Z"));
    await waitFor(() => expect(screen.getByTestId("slot-chooser")).toBeInTheDocument());
    capturedOnCreateNew!();
    await waitFor(() => expect(screen.getByTestId("request-form-dialog")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("save-request"));
    await waitFor(() => expect(createRequest).toHaveBeenCalled());
  });

  it("clicking a calendar event opens the request editor", async () => {
    mockUseRequests.mockReturnValue({ data: [{ id: "r1", name: "Task 1" }], isLoading: false });
    const Wrapper = createWrapper("calendar");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    capturedOnEventClick!("r1");
    await waitFor(() => expect(screen.getByTestId("request-form-dialog")).toBeInTheDocument());
  });

  it("moving a calendar event reschedules it with its current space", async () => {
    mockUseRequests.mockReturnValue({
      data: [{
        id: "r1", name: "Task 1",
        assignments: [{ resourceTypeKey: "space", assignmentStatus: "Planned", resourceId: "s1" }],
      }],
      isLoading: false,
    });
    const Wrapper = createWrapper("calendar");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    capturedOnEventMove!("r1", new Date("2026-06-20T09:00:00Z"), new Date("2026-06-20T11:00:00Z"));
    expect(mockScheduleMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: "r1",
        data: expect.objectContaining({ resourceId: "s1" }),
      }),
    );
  });

  it("calendar dates-set syncs the shared anchor (scale is page-controlled)", () => {
    const Wrapper = createWrapper("calendar");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    const start = new Date("2026-07-01T00:00:00Z");
    act(() => capturedOnDatesSet!(start));
    expect(viewState().anchorTs).toEqual(start);
    // Scale is owned by the page's selector now — the calendar never sets it.
    expect(viewState().scale).toBe("month");
  });

  it("moving a calendar event with no space assignment does nothing", async () => {
    mockUseRequests.mockReturnValue({ data: [{ id: "r1", name: "Task 1" }], isLoading: false });
    const Wrapper = createWrapper("calendar");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    capturedOnEventMove!("r1", new Date("2026-06-20T09:00:00Z"), new Date("2026-06-20T11:00:00Z"));
    expect(mockScheduleMutate).not.toHaveBeenCalled();
  });

  it("closing the calendar form dismisses it", async () => {
    const Wrapper = createWrapper("calendar");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    capturedOnSlotSelect!(new Date("2026-06-20T09:00:00Z"), new Date("2026-06-20T10:00:00Z"));
    await waitFor(() => screen.getByTestId("slot-chooser"));
    capturedOnCreateNew!();
    await waitFor(() => expect(screen.getByTestId("request-form-dialog")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("close-form"));
    expect(screen.queryByTestId("request-form-dialog")).not.toBeInTheDocument();
  });

  // --- Export handler ---

  it("calls exportUtilization via export handler for pdf", async () => {
    const { exportUtilization } = await import("@foundation/src/lib/utils/export-handlers");
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(capturedExportHandler).toBeTruthy();
    await capturedExportHandler!("pdf");
    // Row labels are resolved inside the export (all resource types), so the
    // page no longer passes its spaces list. The 4th argument is the type scope.
    expect(vi.mocked(exportUtilization)).toHaveBeenCalledWith(
      expect.any(Array),
      expect.any(Date),
      expect.any(Date),
      expect.any(Array),
    );
  });

  it("exports only the active tab's resource type", async () => {
    const { exportUtilization } = await import("@foundation/src/lib/utils/export-handlers");
    // The Spaces tab is on screen, so a PDF full of people would disagree with it.
    const Wrapper = createWrapper("stations");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    await capturedExportHandler!("pdf");

    const types = vi.mocked(exportUtilization).mock.calls[0][3];
    expect(types.map((t) => t.key)).toEqual(["space"]);
  });

  it("gives a placeable type no tab of its own", async () => {
    // The floorplan read path never filtered by type — GET /api/sites/{id}/spaces scopes on
    // `rt.has_geometry` — so a tenant-defined placeable type already rendered on the plan. While
    // the grid tabs were "everything except the space key" it also got a tab, listing the same
    // resources a second time under a surface that cannot place them.
    mockResourceTypes.mockReturnValueOnce({
      data: [
        mockResourceType("space", "Space", "Spaces", true, true),
        mockResourceType("zone", "Zone", "Zones", false, true),
        mockResourceType("person", "Person", "People"),
      ],
      isSuccess: true,
    });
    const Wrapper = createWrapper("calendar");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    // Three fixed tabs. A type is a filter inside one of them, never a tab.
    expect(screen.queryByRole("tab", { name: "Zones" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "People" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Assets" })).toBeInTheDocument();
  });

  it("exports every placeable type from the scheduler tab, not just the one the tab names", async () => {
    const { exportUtilization } = await import("@foundation/src/lib/utils/export-handlers");
    // One floorplan holds every placeable type, so a PDF naming only the tab's own key would
    // omit resources that are visibly on the plan.
    mockResourceTypes.mockReturnValueOnce({
      data: [
        mockResourceType("space", "Space", "Spaces", true, true),
        mockResourceType("zone", "Zone", "Zones", false, true),
        mockResourceType("person", "Person", "People"),
      ],
      isSuccess: true,
    });
    const Wrapper = createWrapper("stations");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    await capturedExportHandler!("pdf");

    const types = vi.mocked(exportUtilization).mock.calls[0][3];
    expect(types.map((t) => t.key)).toEqual(["space", "zone"]);
  });

  it("exports every type from the Calendar tab, in tab order", async () => {
    const { exportUtilization } = await import("@foundation/src/lib/utils/export-handlers");
    // Calendar is request-centric — it has no type of its own, so the export
    // covers all of them, sectioned.
    const Wrapper = createWrapper("calendar");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    await capturedExportHandler!("pdf");

    const types = vi.mocked(exportUtilization).mock.calls[0][3];
    expect(types.map((t) => t.key)).toEqual(["space", "person", "tool", "forklift"]);
  });

  it("names the export after what it will contain", async () => {
    const Wrapper = createWrapper("assets", "person");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(capturedExportOffer?.label).toBe("Utilization (People)");
  });

  it("export handler ignores non-pdf formats", async () => {
    const { exportUtilization } = await import("@foundation/src/lib/utils/export-handlers");
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    await capturedExportHandler!("csv");
    expect(vi.mocked(exportUtilization)).not.toHaveBeenCalled();
  });

  // Off-time expansion is covered in hooks/useOffTimeRanges.test.ts and the apply error
  // paths in hooks/useAutoScheduleFlow.test.tsx.

  // --- Double-click on non-existent request ---

  it("does nothing on double-click for unknown request", () => {
    mockUseRequests.mockReturnValue({ data: [], isLoading: false });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("dblclick-request"));
    expect(screen.queryByTestId("request-form-dialog")).not.toBeInTheDocument();
  });

  // --- Drag-end handler paths ---

  // The window the track droppable reports: one 24h day column.
  const VIEW_START_MS = new Date("2024-01-20T00:00:00Z").getTime();
  const VIEW_END_MS = new Date("2024-01-21T00:00:00Z").getTime();

  it("handleDragEnd does nothing when no over target", async () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    act(() => capturedOnDragEnd!({ active: { id: "r1", data: { current: {} } }, over: null }));

    expect(mockScheduleMutateAsync).not.toHaveBeenCalled();
    expect(viewState().spaceOrder).toEqual([]);
  });

  it("handleDragEnd ignores a drop that carries no existing placement", async () => {
    mockUseRequests.mockReturnValue({
      data: [{ id: "r1", name: "Task 1", durationMin: 60 }],
      isLoading: false,
    });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    // Only a scheduled bar is draggable onto a track — the backlog reaches the
    // grid through the "Schedule to…" dialog. A payload with no start/end is
    // therefore not a move we can resolve, and must not reach the mutation.
    capturedOnDragEnd!({
      active: { id: "r1", data: { current: { id: "r1", name: "Task 1", durationMin: 60 } } },
      over: {
        id: "track-s1",
        rect: { left: 0, width: 100 },
        data: { current: { type: "space-track", resourceId: "s1", viewStartMs: VIEW_START_MS, viewEndMs: VIEW_END_MS } },
      },
      delta: { x: 0, y: 0 },
    });

    await Promise.resolve();
    expect(mockScheduleMutateAsync).not.toHaveBeenCalled();
  });

  it("unschedules a request from the bar's context menu", async () => {
    mockUseRequests.mockReturnValue({ data: [{ id: "r1", name: "Task 1" }], isLoading: false });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    fireEvent.click(screen.getByTestId("context-request"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unschedule" }));

    expect(mockScheduleMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: "r1",
        data: expect.objectContaining({ resourceId: null, startTs: null, endTs: null }),
      }),
    );
  });

  it("gives viewers no context menu on the bar", () => {
    vi.mocked(useCanEdit).mockReturnValue(false);
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(screen.queryByTestId("context-request")).not.toBeInTheDocument();
  });

  it("handleDragEnd reorders spaces", async () => {
    mockUseSpaces.mockReturnValue({
      data: [{ id: "s1", name: "Room A" }, { id: "s2", name: "Room B" }],
      isLoading: false,
    });
    useSchedulerViewStore.setState({ spaceOrder: ["s1", "s2"] });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    act(() => capturedOnDragEnd!({
      active: { id: "s1", data: { current: { type: "space-row" } } },
      over: { id: "s2", data: { current: { type: "space-row" } } },
    }));

    expect(viewState().spaceOrder).toEqual(["s2", "s1"]);
  });

  it("handleDragEnd moves a bar to where it was dropped, not to a column edge", async () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    // A 100px track spanning one 24h day column. A 25px drag is a quarter of the
    // view = +6h, so a bar at 06:00 lands at 12:00 — NOT at the column's 00:00
    // edge, which is where the old pointer-to-column resolution put every drop.
    capturedOnDragEnd!({
      active: {
        id: "r1",
        data: {
          current: {
            id: "r1", name: "Task 1", isScheduled: true,
            startTs: "2024-01-20T06:00:00Z", endTs: "2024-01-20T08:00:00Z",
          },
        },
      },
      over: {
        id: "track-s2",
        rect: { left: 0, width: 100 },
        data: { current: { type: "space-track", resourceId: "s2", viewStartMs: VIEW_START_MS, viewEndMs: VIEW_END_MS } },
      },
      delta: { x: 25, y: 0 },
    });

    await waitFor(() => {
      expect(mockScheduleMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId: "r1",
          data: expect.objectContaining({
            resourceId: "s2",
            startTs: "2024-01-20T12:00:00.000Z",
            // Duration preserved exactly — a move never resizes.
            endTs: "2024-01-20T14:00:00.000Z",
          }),
        }),
      );
    });
  });

  it("handleDragEnd leaves a failed move to the mutation's rollback toast", async () => {
    // The schedule mutation rolls the bar back and toasts on its own; the rejection must stop
    // there instead of escaping the drop handler.
    mockScheduleMutateAsync.mockRejectedValueOnce(new Error("conflict"));
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    capturedOnDragEnd!({
      active: {
        id: "r1",
        data: {
          current: {
            id: "r1", name: "Task 1", isScheduled: true,
            startTs: "2024-01-20T06:00:00Z", endTs: "2024-01-20T08:00:00Z",
          },
        },
      },
      over: {
        id: "track-s2",
        rect: { left: 0, width: 100 },
        data: { current: { type: "space-track", resourceId: "s2", viewStartMs: VIEW_START_MS, viewEndMs: VIEW_END_MS } },
      },
      delta: { x: 0, y: 0 },
    });

    await waitFor(() => expect(mockScheduleMutateAsync).toHaveBeenCalledTimes(1));
  });

  it("handleDragEnd keeps the time when a bar is dragged straight to another row", async () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    // No horizontal movement → no time change. The old resolver re-derived the
    // start from the pointer's column, so a purely vertical move could shift it.
    capturedOnDragEnd!({
      active: {
        id: "r1",
        data: {
          current: {
            id: "r1", name: "Task 1", isScheduled: true,
            startTs: "2024-01-20T06:00:00Z", endTs: "2024-01-20T08:00:00Z",
          },
        },
      },
      over: {
        id: "track-s2",
        rect: { left: 0, width: 100 },
        data: { current: { type: "space-track", resourceId: "s2", viewStartMs: VIEW_START_MS, viewEndMs: VIEW_END_MS } },
      },
      delta: { x: 0, y: 120 },
    });

    await waitFor(() => {
      expect(mockScheduleMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId: "r1",
          data: expect.objectContaining({
            resourceId: "s2",
            startTs: "2024-01-20T06:00:00.000Z",
            endTs: "2024-01-20T08:00:00.000Z",
          }),
        }),
      );
    });
  });

  it("does not unschedule a request that is not scheduled", async () => {
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);

    capturedOnDragEnd!({
      active: { id: "r1", data: { current: { id: "r1", isScheduled: false } } },
      over: { id: "unschedule", data: { current: { type: "unschedule" } } },
    });

    expect(mockScheduleMutate).not.toHaveBeenCalled();
  });

  // --- Tab default + site-scoped hook args ---

  it("defaults to the calendar tab when no tab param is present", () => {
    renderWithQuery(<UtilizationPage />, { router: "/" });
    expect(screen.getByRole("tab", { name: "Calendar" })).toHaveAttribute("data-state", "active");
  });

  it("passes undefined site id to scheduling hooks when no site is selected", () => {
    useSiteStore.setState({ selectedSiteId: null });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);
    expect(mockUseSchedulingSettings).toHaveBeenCalledWith(undefined);
    expect(mockUseAvailabilityEvents).toHaveBeenCalledWith(undefined);
  });

  // --- Export end-date computation per scale ---

  it.each(["year", "month", "week", "day", "hour"] as const)(
    "export computes the visible window for scale=%s",
    async (scale) => {
      const { exportUtilization } = await import("@foundation/src/lib/utils/export-handlers");
      const { generateTimeColumns } = await import("@foundation/src/components/utilization/time-grid-utils");
      useSchedulerViewStore.setState({ scale });
      const Wrapper = createWrapper();
      render(<Wrapper><UtilizationPage /></Wrapper>);
      await capturedExportHandler!("pdf");

      // The exported window must be the grid's own columns — snapped to
      // week/month starts — not a raw anchor+1-period span, or the bars land
      // outside the chart.
      const columns = generateTimeColumns(scale, viewState().anchorTs);
      expect(vi.mocked(exportUtilization)).toHaveBeenCalledWith(
        expect.any(Array),
        columns[0].start,
        columns[columns.length - 1].end,
        expect.any(Array),
      );
    },
  );

  // --- Auto-schedule guard ---

  it("auto-schedule click is a no-op when no site is selected", () => {
    mockUseAutoScheduleAvailable.mockReturnValue(true);
    useSiteStore.setState({ selectedSiteId: null });
    const Wrapper = createWrapper();
    render(<Wrapper><UtilizationPage /></Wrapper>);
    fireEvent.click(screen.getByTestId("auto-schedule-btn"));
    expect(mockPreviewMutateAsync).not.toHaveBeenCalled();
  });

  describe("My tasks", () => {
    // These tests override two mocks the rest of the file leaves at their defaults, and the
    // describes further down have no beforeEach of their own, so the defaults come back here.
    afterEach(() => {
      mockResourceTypes.mockReturnValue(DEFAULT_RESOURCE_TYPES());
      mockUseMyResource.mockReturnValue({ data: null, isLoading: false });
    });

    const MY_RESOURCE = { id: "person-me", name: "Me", resourceTypeKey: "person" };
    /** A scheduled request on station s1 with one person assignment. */
    const withPerson = (id: string, personId: string, status?: "Cancelled") => makeRequest({
      id, name: id, isScheduled: true,
      startTs: "2099-01-15T08:00:00Z", endTs: "2099-01-15T10:00:00Z",
      assignments: [spaceAssignment("s1"), makeAssignment(personId, "person", status ? { assignmentStatus: status } : {})],
    });
    const mine = withPerson("r-mine", "person-me");
    const theirs = withPerson("r-theirs", "person-other");
    const cancelledMine = withPerson("r-cancelled", "person-me", "Cancelled");

    it("does not look up the caller's resource, and offers no toggle, while no type lists members", () => {
      mockUseRequests.mockReturnValue({ data: [mine, theirs], isLoading: false });
      render(<UtilizationPage />, { wrapper: createWrapper("calendar") });

      expect(mockUseMyResource).toHaveBeenCalledWith(false);
      expect(screen.queryByRole("button", { name: "My tasks" })).not.toBeInTheDocument();
      expect(capturedCalendarEvents.map((e) => e.id)).toEqual(["r-mine", "r-theirs"]);
    });

    it("offers no toggle to a member without a linked resource", () => {
      mockResourceTypes.mockReturnValue(MEMBER_RESOURCE_TYPES());
      mockUseMyResource.mockReturnValue({ data: null, isLoading: false });
      render(<UtilizationPage />, { wrapper: createWrapper("calendar") });

      expect(mockUseMyResource).toHaveBeenCalledWith(true);
      expect(screen.queryByRole("button", { name: "My tasks" })).not.toBeInTheDocument();
    });

    it("narrows the calendar to the caller's live assignments when pressed, and widens it again", async () => {
      mockResourceTypes.mockReturnValue(MEMBER_RESOURCE_TYPES());
      mockUseMyResource.mockReturnValue({ data: MY_RESOURCE, isLoading: false });
      mockUseRequests.mockReturnValue({ data: [mine, theirs, cancelledMine], isLoading: false });
      render(<UtilizationPage />, { wrapper: createWrapper("calendar") });

      const toggle = screen.getByRole("button", { name: "My tasks" });
      expect(toggle).toHaveAttribute("aria-pressed", "false");
      expect(capturedCalendarEvents).toHaveLength(3);

      await userEvent.click(toggle);
      expect(screen.getByRole("button", { name: "My tasks" })).toHaveAttribute("aria-pressed", "true");
      expect(capturedCalendarEvents.map((e) => e.id)).toEqual(["r-mine"]);

      await userEvent.click(screen.getByRole("button", { name: "My tasks" }));
      expect(screen.getByRole("button", { name: "My tasks" })).toHaveAttribute("aria-pressed", "false");
      expect(capturedCalendarEvents).toHaveLength(3);
    });

    it("opens narrowed from a bookmarked ?mine=1", () => {
      mockResourceTypes.mockReturnValue(MEMBER_RESOURCE_TYPES());
      mockUseMyResource.mockReturnValue({ data: MY_RESOURCE, isLoading: false });
      mockUseRequests.mockReturnValue({ data: [mine, theirs], isLoading: false });
      render(<UtilizationPage />, { wrapper: createWrapper("calendar", undefined, false, "&mine=1") });

      expect(screen.getByRole("button", { name: "My tasks" })).toHaveAttribute("aria-pressed", "true");
      expect(capturedCalendarEvents.map((e) => e.id)).toEqual(["r-mine"]);
    });

    it("ignores ?mine=1 when the caller has no resource to filter by", () => {
      mockResourceTypes.mockReturnValue(MEMBER_RESOURCE_TYPES());
      mockUseRequests.mockReturnValue({ data: [mine, theirs], isLoading: false });
      render(<UtilizationPage />, { wrapper: createWrapper("calendar", undefined, false, "&mine=1") });

      expect(capturedCalendarEvents).toHaveLength(2);
    });
  });
});

describe("time navigation", () => {
  const anchor = new Date("2024-06-15T12:00:00Z");

  it.each([
    ["year", 1, "2024-07-15"],
    ["year", -1, "2024-05-15"],
    ["month", 1, "2024-07-15"],
    ["month", -1, "2024-05-15"],
    ["week", 1, "2024-06-22"],
    ["week", -1, "2024-06-08"],
    ["day", 1, "2024-06-16"],
    ["day", -1, "2024-06-14"],
    ["hour", 1, "2024-06-16"],
    ["hour", -1, "2024-06-14"],
  ] as const)("scale=%s direction=%d", (scale, direction, expected) => {
    const result = navigateCalendarPeriod(anchor, scale, direction);
    expect(result.toISOString()).toContain(expected);
  });

  // ── Per-type tabs ─────────────────────────────────────────────────────────
  // Tabs are derived from the active resource types, so a built-in `tool` and a tenant-defined
  // type are first-class without the page naming either of them.

  it("stacks a grid per selected asset type under the one Assets tab", () => {
    const Wrapper = createWrapper("assets", "tool,forklift");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    // Four fixed tabs; the types are a filter within Assets, not tabs of their own.
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Calendar", "Stations", "Assets", "Requests",
    ]);
    expect(screen.getByTestId("tool-utilization-grid")).toBeInTheDocument();
    expect(screen.getByTestId("forklift-utilization-grid")).toBeInTheDocument();
    // Placeable types belong to Stations, never to the asset stack.
    expect(screen.queryByTestId("space-utilization-grid")).not.toBeInTheDocument();
  });

  it("drops a filtered-out type from the asset stack", () => {
    const Wrapper = createWrapper("assets", "tool");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(screen.getByTestId("tool-utilization-grid")).toBeInTheDocument();
    expect(screen.queryByTestId("forklift-utilization-grid")).not.toBeInTheDocument();
  });

  it("falls back to Calendar when the URL names a type that is not active", () => {
    const Wrapper = createWrapper("vanished-type");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(screen.getByRole("tab", { name: "Calendar" })).toHaveAttribute("data-state", "active");
  });

  it("corrects the URL when it names a tab that no longer exists", async () => {
    // Rendering Calendar while ?tab= still says "vanished-type" leaves reload and the back
    // button disagreeing with the screen.
    const Wrapper = createWrapper("vanished-type");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Calendar" })).toHaveAttribute("data-state", "active"),
    );
    await waitFor(() => expect(window.location.search).not.toContain("vanished-type"));
  });

  it("offers auto-schedule on a grid tab filtered to one type, never on Calendar", async () => {
    mockUseAutoScheduleAvailable.mockReturnValue(true);
    const Wrapper = createWrapper("calendar");
    const { unmount } = render(<Wrapper><UtilizationPage /></Wrapper>);
    expect(screen.queryByTestId("auto-schedule-btn")).not.toBeInTheDocument();
    unmount();

    const ToolWrapper = createWrapper("assets", "tool");
    render(<ToolWrapper><UtilizationPage /></ToolWrapper>);
    expect(await screen.findByTestId("auto-schedule-btn")).toBeInTheDocument();
  });

  it("keeps auto-schedule offered while the filter names several types", async () => {
    // One run covers every selected type (see "solves for the filtered types"); only a missing
    // site disables the button. This used to assert `disabled` and passed only because the test
    // before it had left the site store empty.
    mockUseAutoScheduleAvailable.mockReturnValue(true);
    const Wrapper = createWrapper("assets", "tool,forklift");
    render(<Wrapper><UtilizationPage /></Wrapper>);

    expect(await screen.findByTestId("auto-schedule-btn")).toBeEnabled();
  });

  describe("stations grid search and filters", () => {
    // Status is derived from the schedule (withEffectiveStatus), so the dates decide it: an
    // undated request reads as New, one that has already ended as Done.
    const twoScheduled = [
      { id: "r1", name: "Fabricate frame", status: "new", assignments: [] },
      {
        id: "r2",
        name: "Finish weld",
        status: "new",
        startTs: "2020-01-01T09:00:00Z",
        endTs: "2020-01-01T11:00:00Z",
        assignments: [],
      },
    ];

    it("shows the grid's own key, not the calendar's statuses", () => {
      const Wrapper = createWrapper("stations");
      render(<Wrapper><UtilizationPage /></Wrapper>);

      // A grid bar is coloured by what it does to the station, never by request status.
      expect(screen.getByText("Assigned")).toBeInTheDocument();
      expect(screen.getByText("Overbooked")).toBeInTheDocument();
      expect(screen.getByText("Off-time")).toBeInTheDocument();
    });

    it("narrows the grid's requests to the search", async () => {
      mockUseRequests.mockReturnValue({ data: twoScheduled, isLoading: false });
      const Wrapper = createWrapper("stations");
      render(<Wrapper><UtilizationPage /></Wrapper>);

      await userEvent.type(screen.getByLabelText("Search requests"), "weld");

      await waitFor(() =>
        expect(screen.getByTestId("scheduler-grid")).toHaveAttribute(
          "data-request-names",
          "Finish weld",
        ),
      );
    });

    it("narrows the grid's requests by status", async () => {
      mockUseRequests.mockReturnValue({ data: twoScheduled, isLoading: false });
      const Wrapper = createWrapper("stations");
      render(<Wrapper><UtilizationPage /></Wrapper>);

      await userEvent.click(screen.getByRole("button", { name: "Filter by status" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Done" }));

      await waitFor(() =>
        expect(screen.getByTestId("scheduler-grid")).toHaveAttribute(
          "data-request-names",
          "Fabricate frame",
        ),
      );
    });

    it("leaves the station rows alone, so a match stays findable", async () => {
      mockUseRequests.mockReturnValue({ data: twoScheduled, isLoading: false });
      const Wrapper = createWrapper("stations");
      render(<Wrapper><UtilizationPage /></Wrapper>);

      await userEvent.type(screen.getByLabelText("Search requests"), "nothing matches");

      // The filter hides bars, never stations: which station is empty is part of the answer.
      await waitFor(() =>
        expect(screen.getByTestId("scheduler-grid")).toHaveAttribute("data-request-names", ""),
      );
      expect(screen.getByTestId("scheduler-grid")).toBeInTheDocument();
    });
  });

  describe("assets tab search and filters", () => {
    it("carries one search for the whole tab, named after the tab", async () => {
      // Not "Search people": the tab stacks a grid per selected type, so a box labelled after one
      // of them would be wrong the moment a second type is shown.
      const Wrapper = createWrapper("assets");
      render(<Wrapper><UtilizationPage /></Wrapper>);

      expect(await screen.findByLabelText("Search assets")).toBeInTheDocument();
      expect(screen.queryByLabelText(/Search people/i)).not.toBeInTheDocument();
    });

    it("shows one search however many types are stacked", async () => {
      const Wrapper = createWrapper("assets", "tool,forklift");
      render(<Wrapper><UtilizationPage /></Wrapper>);

      expect(await screen.findAllByLabelText("Search assets")).toHaveLength(1);
    });

    it("shows the asset grids' own key, not the calendar's statuses", () => {
      const Wrapper = createWrapper("assets");
      render(<Wrapper><UtilizationPage /></Wrapper>);

      expect(screen.getByText("Booked")).toBeInTheDocument();
      expect(screen.getByText("Overbooked")).toBeInTheDocument();
      expect(screen.queryByText("In Progress")).not.toBeInTheDocument();
    });

    it("hands the same filter to every stacked grid", async () => {
      const Wrapper = createWrapper("assets", "tool,forklift");
      render(<Wrapper><UtilizationPage /></Wrapper>);

      await userEvent.type(screen.getByLabelText("Search assets"), "drill");

      await waitFor(() => {
        for (const key of ["tool", "forklift"]) {
          expect(screen.getByTestId(`${key}-utilization-grid`)).toHaveAttribute(
            "data-query",
            "drill",
          );
        }
      });
    });
  });
});

describe("Requests tab — canvas views and time controls", () => {
  it("defaults to the timeline view with the time controls showing", async () => {
    const Wrapper = createWrapper("requests");
    render(<Wrapper><UtilizationPage /></Wrapper>);
    const stub = await screen.findByTestId("site-plan-canvas-stub");
    expect(stub).toHaveAttribute("data-view", "timeline");
    expect(screen.getByTestId("time-navigator")).toBeInTheDocument();
  });

  it("switching to Structure hides the time controls — that view has no time axis", async () => {
    const Wrapper = createWrapper("requests");
    render(<Wrapper><UtilizationPage /></Wrapper>);
    await screen.findByTestId("site-plan-canvas-stub");
    fireEvent.click(screen.getByRole("button", { name: "Structure" }));
    expect(screen.getByTestId("site-plan-canvas-stub")).toHaveAttribute("data-view", "structure");
    expect(screen.queryByTestId("time-navigator")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    expect(screen.getByTestId("time-navigator")).toBeInTheDocument();
  });
});

describe("Requests tab — where the canvas sends you", () => {
  // The canvas shows tasks from any point in time, so both routes are deep links rather
  // than anything resolved from the page's in-memory feeds.
  it("opens a task in the request editor", async () => {
    const Wrapper = createWrapper("requests");
    render(<Wrapper><UtilizationPage /></Wrapper>);
    await screen.findByTestId("site-plan-canvas-stub");
    fireEvent.click(screen.getByText("stub-open-request"));
    expect(mockNavigate).toHaveBeenCalledWith("/requests?edit=req-9");
  });

  it("sends a band's Sequence action to that group's planner", async () => {
    const Wrapper = createWrapper("requests");
    render(<Wrapper><UtilizationPage /></Wrapper>);
    await screen.findByTestId("site-plan-canvas-stub");
    fireEvent.click(screen.getByText("stub-open-planner"));
    expect(mockNavigate).toHaveBeenCalledWith("/requests/grp-9/plan");
  });
});
