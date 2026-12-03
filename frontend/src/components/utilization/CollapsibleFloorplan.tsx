import {
  SpaceDrawingCanvas,
  type SpaceDrawingCanvasProps,
} from "@foundation/src/components/requests/SpaceDrawingCanvas";
import { ZoomControls } from "@foundation/src/components/requests/plan/ZoomControls";
import { useAnchoredZoom } from "@foundation/src/hooks/useAnchoredZoom";
import { Legend } from "@foundation/src/components/ui/Legend";
import { SPACE_CANVAS_COLORS, SPACE_LEGEND_CELL_CLASS, SPACE_LEGEND_BORDER_CLASS, type SpaceStatus } from "@foundation/src/components/utilization/schedule-colors";
import { Button } from "@foundation/src/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@foundation/src/components/ui/dialog";
import { ROUTE_STATIONS_FLOORPLAN } from "@foundation/src/constants/auth";
import { LoadingSpinner } from "@foundation/src/components/ui/LoadingSpinner";
import { useFloorplanViewData } from "@foundation/src/hooks/useFloorplan";
import { usePlaceableResources } from "@foundation/src/hooks/usePlaceableResources";
import { useSiteStore } from "@foundation/src/store/site-store";
import { getPlacementResourceId } from "@foundation/src/domain/scheduling/request-assignments";
import { usePlaceableTypeKeys } from "@foundation/src/hooks/usePlaceableResources";
import type { Request } from "@foundation/src/types/requests";
import { ChevronDown, ChevronUp, GripHorizontal, MapPin } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";

interface CollapsibleFloorplanProps {
  isCollapsed: boolean;
  onToggle: () => void;
  timeCursorTs: Date;
  requests: Request[];
  /** Set of request IDs that currently have at least one conflict — used for floorplan highlighting. */
  conflicts: ReadonlySet<string>;
  height: number;
  onHeightChange: (height: number) => void;
}

const MIN_HEIGHT = 150;
const MAX_HEIGHT = 600;

export function CollapsibleFloorplan({
  isCollapsed,
  onToggle,
  timeCursorTs,
  requests,
  conflicts,
  height,
  onHeightChange,
}: CollapsibleFloorplanProps) {
  const selectedSiteId = useSiteStore((state) => state.selectedSiteId);

  const {
    data: floorplanData,
    isLoading: isLoadingFloorplan,
    error: floorplanError,
  } = useFloorplanViewData(selectedSiteId, !isCollapsed);

  const {
    data: spaces = [],
    error: spacesError,
  } = usePlaceableResources(selectedSiteId);

  const [isZoomed, setIsZoomed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartY = useRef(0);
  const dragStartHeight = useRef(0);

  // Handle resize drag via pointer events (supports mouse, touch, pen)
  const handlePointerDown = (e: React.PointerEvent) => {
    if (isCollapsed) return;
    setIsDragging(true);
    dragStartY.current = e.clientY;
    dragStartHeight.current = height;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  useEffect(() => {
    if (!isDragging) return;

    const handlePointerMove = (e: PointerEvent) => {
      const deltaY = e.clientY - dragStartY.current;
      const newHeight = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, dragStartHeight.current + deltaY));
      onHeightChange(newHeight);
    };

    const handlePointerUp = () => {
      setIsDragging(false);
    };

    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerUp);

    return () => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);
    };
  }, [isDragging, onHeightChange]);

  const handleResizeKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (isCollapsed) return;
      const step = e.shiftKey ? 50 : 10;
      if (e.key === "ArrowDown" || e.key === "ArrowRight") {
        e.preventDefault();
        onHeightChange(Math.min(MAX_HEIGHT, height + step));
      } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
        e.preventDefault();
        onHeightChange(Math.max(MIN_HEIGHT, height - step));
      }
    },
    [isCollapsed, height, onHeightChange],
  );

  const placeableKeys = usePlaceableTypeKeys();
  // Memoize cursor-time filtering
  const { occupiedResourceIds, conflictingResourceIds } = useMemo(() => {
    const active = requests.filter((req) => {
      if (!req.startTs || !req.endTs || !getPlacementResourceId(req, placeableKeys)) return false;
      const start = new Date(req.startTs);
      const end = new Date(req.endTs);
      return start <= timeCursorTs && timeCursorTs < end;
    });

    return {
      occupiedResourceIds: new Set(active.map((req) => getPlacementResourceId(req, placeableKeys)!)),
      conflictingResourceIds: new Set(
        active.filter((req) => conflicts.has(req.id)).map((req) => getPlacementResourceId(req, placeableKeys)!),
      ),
    };
  }, [requests, timeCursorTs, conflicts, placeableKeys]);

  const spacesWithGeometry = useMemo(
    () => spaces.filter((s) => s.geometry),
    [spaces],
  );

  const spaceColors = useMemo(
    () =>
      Object.fromEntries(
        spacesWithGeometry.map((space) => {
          const status: SpaceStatus = conflictingResourceIds.has(space.id)
            ? 'conflict'
            : occupiedResourceIds.has(space.id)
              ? 'occupied'
              : 'available';
          return [space.id, SPACE_CANVAS_COLORS[status]];
        }),
      ),
    [spacesWithGeometry, occupiedResourceIds, conflictingResourceIds],
  );

  const fetchError = floorplanError || spacesError;

  // The canvas and its legend are shown twice: in the panel and, larger, in the zoom dialog.
  // Both read the same cursor-time colours, so the two views never disagree.
  const canvasProps: SpaceDrawingCanvasProps | null = floorplanData
    ? {
        floorplanUrl: floorplanData.blobUrl,
        floorplanDimensions: { width: floorplanData.widthPx, height: floorplanData.heightPx },
        drawingMode: "none",
        onDrawingComplete: () => {},
        onDrawingCancel: () => {},
        existingSpaces: spaces.map((space) => ({
          id: space.id,
          name: space.name,
          code: space.code,
          geometry: space.geometry,
        })),
        fitMode: "contain",
        spaceColors,
        className: "h-full w-full",
      }
    : null;

  const legend = (
    <Legend
      className="absolute top-2 right-2 gap-x-3 text-xs text-muted-foreground"
      items={[
        {
          className: `${SPACE_LEGEND_CELL_CLASS.available} ${SPACE_LEGEND_BORDER_CLASS.available}`,
          label: `Available (${spacesWithGeometry.length - occupiedResourceIds.size})`,
        },
        {
          className: `${SPACE_LEGEND_CELL_CLASS.occupied} ${SPACE_LEGEND_BORDER_CLASS.occupied}`,
          label: `Occupied (${occupiedResourceIds.size - conflictingResourceIds.size})`,
        },
        ...(conflictingResourceIds.size > 0
          ? [{
              className: `${SPACE_LEGEND_CELL_CLASS.conflict} ${SPACE_LEGEND_BORDER_CLASS.conflict}`,
              label: `Conflict (${conflictingResourceIds.size})`,
            }]
          : []),
      ]}
    />
  );

  return (
    <div className="rounded-xl border bg-card overflow-hidden">
      {/* Header - Always visible */}
      <div className="h-10 px-4 flex items-center justify-between border-b">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium">Floorplan</h3>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onToggle}
          aria-expanded={!isCollapsed}
          className="h-8 px-2"
        >
          {isCollapsed ? (
            <>
              <ChevronDown className="h-4 w-4 mr-1" />
              Expand
            </>
          ) : (
            <>
              <ChevronUp className="h-4 w-4 mr-1" />
              Collapse
            </>
          )}
        </Button>
      </div>

      {/* Floorplan content */}
      {!isCollapsed && (
        <>
          <div style={{ height: `${height}px` }} className="p-4 bg-card overflow-hidden">
            {isLoadingFloorplan ? (
              <LoadingSpinner fullScreen={false} message="Loading floorplan…" />
            ) : fetchError ? (
              <div className="h-full flex items-center justify-center text-destructive text-sm">
                Failed to load floorplan. Please try refreshing.
              </div>
            ) : !selectedSiteId ? (
              <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
                Select a site to view floorplan
              </div>
            ) : !canvasProps ? (
              <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
                <div className="text-center flex flex-col items-center gap-2">
                  <MapPin className="h-8 w-8 text-muted-foreground/60" aria-hidden />
                  <p>No floorplan uploaded for this site</p>
                  <Button asChild variant="default" size="sm">
                    <Link to={ROUTE_STATIONS_FLOORPLAN}>Upload floorplan</Link>
                  </Button>
                </div>
              </div>
            ) : (
              <div
                role="button"
                tabIndex={0}
                aria-label="Zoom floorplan"
                title="Click to zoom"
                className="h-full w-full relative cursor-zoom-in rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setIsZoomed(true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setIsZoomed(true);
                  }
                }}
              >
                <SpaceDrawingCanvas {...canvasProps} />
                {legend}
              </div>
            )}
          </div>

          {canvasProps && (
            <Dialog open={isZoomed} onOpenChange={setIsZoomed}>
              {/* A viewer, not a form: it takes the viewport so details are legible. */}
              <DialogContent className="h-[90dvh] max-h-[90dvh] w-[95vw] max-w-[95vw] sm:max-w-[95vw] p-4">
                <ZoomedFloorplan canvasProps={canvasProps} legend={legend} />
              </DialogContent>
            </Dialog>
          )}

          {/* Resize handle */}
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize floorplan panel"
            aria-valuenow={height}
            aria-valuemin={MIN_HEIGHT}
            aria-valuemax={MAX_HEIGHT}
            tabIndex={0}
            className="h-1 bg-border hover:bg-primary cursor-ns-resize group flex items-center justify-center relative touch-none"
            onPointerDown={handlePointerDown}
            onKeyDown={handleResizeKeyDown}
          >
            <GripHorizontal className="h-4 w-4 text-muted-foreground group-hover:text-primary absolute" />
          </div>
        </>
      )}
    </div>
  );
}

/** Largest zoom on top of the screen fit; enough to read a station label on a site plan. */
const ZOOMED_MAX = 4;

/**
 * The zoom dialog's body. 100% fits the plan to the dialog, so the starting size follows the
 * screen; the reader zooms in from there with the buttons, Ctrl/⌘ + wheel or a trackpad pinch.
 * Its own component so the zoom state starts fresh each time the dialog opens.
 */
function ZoomedFloorplan({
  canvasProps,
  legend,
}: {
  canvasProps: SpaceDrawingCanvasProps;
  legend: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const zoom = useAnchoredZoom(scrollRef, { min: 1, max: ZOOMED_MAX, wheel: true, pan: true });

  return (
    <>
      <div className="flex items-center gap-4 pr-8">
        <DialogTitle className="text-sm font-medium">Floorplan</DialogTitle>
        <DialogDescription className="text-xs">
          Pinch, or hold Ctrl and scroll, to zoom. Drag with the right mouse button to move.
        </DialogDescription>
        <ZoomControls zoom={zoom} className="ml-auto" />
      </div>
      <div className="relative min-h-0 flex-1">
        <SpaceDrawingCanvas {...canvasProps} upscaleToFit zoom={zoom.zoom} scrollRef={scrollRef} />
        {legend}
      </div>
    </>
  );
}
