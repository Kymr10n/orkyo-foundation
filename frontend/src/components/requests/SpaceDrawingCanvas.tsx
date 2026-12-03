/**
 * SpaceDrawingCanvas - Interactive canvas for drawing spaces on a floorplan
 *
 * Features:
 * - Rectangle drawing (2 clicks: top-left, bottom-right)
 * - Polygon drawing (multiple clicks, double-click to complete)
 * - Visual feedback during drawing
 * - Coordinate transformation (screen to floorplan coordinates)
 */

import { cn } from "@foundation/src/lib/utils";
import type { Coordinate, DrawingMode, ResourceGeometry } from "@foundation/src/types/geometry";
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useCallback,
} from "react";
import { SpaceShapeSvg } from "./SpaceShapeSvg";
import { DrawingPreviewSvg } from "./DrawingPreviewSvg";
import { CanvasInstructions } from "./CanvasInstructions";
export interface SpaceDrawingCanvasProps {
  /** Floorplan image URL */
  floorplanUrl?: string;
  /** Floorplan dimensions in pixels */
  floorplanDimensions?: { width: number; height: number };
  /** Current drawing mode */
  drawingMode: DrawingMode;
  /** Callback when drawing is complete */
  onDrawingComplete: (geometry: ResourceGeometry) => void;
  /** Callback when drawing is cancelled */
  onDrawingCancel: () => void;
  /** Existing placeable resources to display. Structurally typed rather than tied to
   *  ResourceInfo — the canvas draws shapes and needs nothing else. Nullable code/geometry match
   *  the wire shape, where an absent value is null rather than undefined. */
  existingSpaces?: {
    id: string;
    name: string;
    code?: string | null;
    geometry?: ResourceGeometry | null;
  }[];
  /** Right-click on a placed shape. Reports the pointer position so the caller can anchor a menu. */
  onSpaceContextMenu?: (resourceId: string, position: { x: number; y: number }) => void;
  /** When true, spaces are interactive: single-click selects, drag moves, handles resize */
  editEnabled?: boolean;
  /** Selected space ID */
  selectedResourceId?: string;
  /** Callback when a space is clicked (null = clicked empty canvas → deselect) */
  onSpaceClick?: (resourceId: string | null) => void;
  /** Callback when a space is double-clicked (open detail dialog; works regardless of editEnabled) */
  onSpaceDoubleClick?: (resourceId: string) => void;
  /** Callback when a space is moved */
  onSpaceMove?: (resourceId: string, newGeometry: ResourceGeometry) => void;
  /** Callback when a space is resized */
  onSpaceResize?: (resourceId: string, newGeometry: ResourceGeometry) => void;
  /** Current zoom level */
  zoom?: number;
  /** Custom colors per space ID - { fill, stroke } */
  spaceColors?: Record<string, { fill: string; stroke: string }>;
  /** How to scale to fit: 'width' (scroll vertically), 'contain' (fit both) */
  fitMode?: 'width' | 'contain';
  /** Scale the fit above the image's own size. Off by default: an editor shows real pixels. */
  upscaleToFit?: boolean;
  /** The canvas's scroll container, for a caller that drives zoom (see `useAnchoredZoom`). */
  scrollRef?: Ref<HTMLDivElement>;
  /** Class name for styling */
  className?: string;
}

/**
 * How far the pointer must travel, in screen pixels, before a press on a shape counts as a drag
 * rather than a click.
 *
 * Screen pixels rather than canvas units: canvas units scale with zoom, so the same physical
 * wobble is a fraction of a unit zoomed in and several units zoomed out. Roughly what a hand
 * moves while clicking, and well under a deliberate drag.
 */
const DRAG_THRESHOLD_PX = 4;

export function SpaceDrawingCanvas({
  floorplanUrl,
  floorplanDimensions,
  drawingMode,
  onDrawingComplete,
  onDrawingCancel,
  existingSpaces = [],
  onSpaceContextMenu,
  editEnabled = false,
  selectedResourceId,
  onSpaceClick,
  onSpaceDoubleClick,
  onSpaceMove,
  onSpaceResize,
  zoom = 1,
  spaceColors,
  fitMode = 'width',
  upscaleToFit = false,
  scrollRef,
  className,
}: SpaceDrawingCanvasProps) {
  const [drawingPoints, setDrawingPoints] = useState<Coordinate[]>([]);
  const [mousePosition, setMousePosition] = useState<Coordinate | null>(null);
  // True when not actively drawing — used to guard several event handlers.
  const isPassiveMode = drawingMode === "none";

  const [draggingSpace, setDraggingSpace] = useState<{
    id: string;
    startPos: Coordinate;
    geometry: ResourceGeometry;
  } | null>(null);
  /**
   * A press on a shape that has not become a drag yet.
   *
   * Pressing used to start the drag outright, which made every click a one-pixel move: the
   * pointer never holds perfectly still between press and release, and the shape crept each time
   * someone selected it. A press is only a drag once it travels far enough to mean one — until
   * then it is a click, and a click only selects.
   */
  const [pendingDrag, setPendingDrag] = useState<{
    id: string;
    startPos: Coordinate;
    startScreen: { x: number; y: number };
    geometry: ResourceGeometry;
  } | null>(null);
  const [resizingSpace, setResizingSpace] = useState<{
    id: string;
    handleIndex: number;
    geometry: ResourceGeometry;
  } | null>(null);
  const [baseScale, setBaseScale] = useState<number | null>(null);
  const baseScaleRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  useImperativeHandle(scrollRef, () => containerRef.current as HTMLDivElement, []);

  // Calculate base scale to fit container
  const updateBaseScale = useCallback(() => {
    if (!containerRef.current || !floorplanDimensions) return;

    const containerWidth = containerRef.current.clientWidth - 32; // Account for padding
    const containerHeight = containerRef.current.clientHeight - 32;
    const imageWidth = floorplanDimensions.width;
    const imageHeight = floorplanDimensions.height;

    if (imageWidth <= 0 || containerWidth <= 50) return;

    const maxScale = upscaleToFit ? Infinity : 1;
    let newScale: number;
    if (fitMode === 'contain' && imageHeight > 0 && containerHeight > 50) {
      // Scale to fit both width and height (for fixed-height containers)
      const scaleX = containerWidth / imageWidth;
      const scaleY = containerHeight / imageHeight;
      newScale = Math.min(scaleX, scaleY, maxScale);
    } else {
      // Scale to fit width only (scrollable containers)
      newScale = Math.min(containerWidth / imageWidth, maxScale);
    }

    // Only update if significantly different to avoid layout thrashing
    if (baseScaleRef.current === null || Math.abs(newScale - baseScaleRef.current) > 0.01) {
      baseScaleRef.current = newScale;
      setBaseScale(newScale);
    }
  }, [floorplanDimensions, fitMode, upscaleToFit]);

  // Update base scale on mount and resize
  useEffect(() => {
    updateBaseScale();

    const resizeObserver = new ResizeObserver(updateBaseScale);
    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => resizeObserver.disconnect();
  }, [updateBaseScale]);

  // Reset drawing when the mode changes — a render-phase update, not an effect (see useEntityFormDialog.ts).
  const [syncedMode, setSyncedMode] = useState(drawingMode);
  if (syncedMode !== drawingMode) {
    setSyncedMode(drawingMode);
    if (isPassiveMode) {
      setDrawingPoints([]);
      setMousePosition(null);
    }
  }

  // Convert screen coordinates to canvas coordinates (accounting for zoom and offset)
  const screenToCanvas = (screenX: number, screenY: number): Coordinate => {
    if (!canvasRef.current) return { x: screenX, y: screenY };

    const rect = canvasRef.current.getBoundingClientRect();
    const effectiveScale = (baseScale ?? 1) * zoom;

    // Convert screen coordinates to canvas coordinates, accounting for scale
    return {
      x: (screenX - rect.left) / effectiveScale,
      y: (screenY - rect.top) / effectiveScale,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pos = screenToCanvas(e.clientX, e.clientY);

    // A press becomes a drag here, once it has travelled far enough to be one. Measured on
    // screen rather than on the canvas: canvas units scale with zoom, so a canvas-space
    // threshold would be strict when zoomed in and useless when zoomed out.
    if (pendingDrag && !draggingSpace) {
      const travelled = Math.hypot(
        e.clientX - pendingDrag.startScreen.x,
        e.clientY - pendingDrag.startScreen.y,
      );
      if (travelled >= DRAG_THRESHOLD_PX) {
        setDraggingSpace({
          id: pendingDrag.id,
          startPos: pendingDrag.startPos,
          geometry: pendingDrag.geometry,
        });
        setPendingDrag(null);
        setMousePosition(pos);
      }
      return;
    }

    // For resize/drag/draw previews, mousePosition drives the render — just update it.
    if (resizingSpace || draggingSpace || !isPassiveMode) {
      setMousePosition(pos);
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Only the primary button edits: a right press opens the context menu or, dragged, moves
    // the view (useAnchoredZoom's pan), and must never start a move or a resize.
    if (e.button !== 0) return;

    // Check for resize handle click (handles only render while editing)
    if (editEnabled) {
      const target = e.target as HTMLElement;
      const handleElement = target.closest("[data-resize-handle]");

      if (handleElement) {
        e.preventDefault();
        const resourceId = handleElement.getAttribute("data-space-id");
        const handleIndex = parseInt(
          handleElement.getAttribute("data-handle-index") || "0",
        );
        const space = existingSpaces.find((s) => s.id === resourceId);

        if (space?.geometry && onSpaceResize) {
          const pos = screenToCanvas(e.clientX, e.clientY);
          setMousePosition(pos);
          setResizingSpace({
            id: space.id,
            handleIndex,
            geometry: space.geometry,
          });
        }
        return;
      }
    }

    // Only allow dragging in view-passive mode while editing
    if (drawingMode !== "none" || !editEnabled) return;

    const target = e.target as HTMLElement;
    const spaceElement = target.closest("[data-space-id]");

    if (spaceElement) {
      e.preventDefault();
      const resourceId = spaceElement.getAttribute("data-space-id");
      const space = existingSpaces.find((s) => s.id === resourceId);

      if (space?.geometry) {
        // Select on press so the resize handles appear immediately — the user can
        // then drag the body to move or grab a handle to resize, without a
        // separate click-to-select step.
        if (selectedResourceId !== space.id) onSpaceClick?.(space.id);
        if (onSpaceMove) {
          const pos = screenToCanvas(e.clientX, e.clientY);
          // Held, not yet moved. handlePointerMove decides whether this becomes a drag.
          setPendingDrag({
            id: space.id,
            startPos: pos,
            startScreen: { x: e.clientX, y: e.clientY },
            geometry: space.geometry,
          });
        }
      }
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Handle resize completion
    if (resizingSpace && onSpaceResize && mousePosition) {
      const space = existingSpaces.find((s) => s.id === resizingSpace.id);
      if (!space?.geometry) {
        setResizingSpace(null);
        setMousePosition(null);
        return;
      }

      if (space.geometry.type === "rectangle") {
        // For rectangles, create new geometry with updated corner
        const newCoords = [...resizingSpace.geometry.coordinates];
        newCoords[resizingSpace.handleIndex] = mousePosition;

        const newGeometry: ResourceGeometry = {
          type: "rectangle",
          coordinates: newCoords,
        };

        onSpaceResize(resizingSpace.id, newGeometry);
      } else if (space.geometry.type === "polygon") {
        // For polygons, create new geometry with updated vertex
        const newCoords = [...resizingSpace.geometry.coordinates];
        newCoords[resizingSpace.handleIndex] = mousePosition;

        const newGeometry: ResourceGeometry = {
          type: "polygon",
          coordinates: newCoords,
        };

        onSpaceResize(resizingSpace.id, newGeometry);
      } else if (space.geometry.type === "circle") {
        // Deliberately not the generic `coords[handleIndex] = point` the other two use: writing
        // the centre through explicitly makes "a resize never moves the centre" a property of the
        // code rather than a consequence of index 1 happening to be the only handle.
        onSpaceResize(resizingSpace.id, {
          type: "circle",
          coordinates: [resizingSpace.geometry.coordinates[0], mousePosition],
        });
      }

      setResizingSpace(null);
      setMousePosition(null);
      return;
    }

    // A press that never travelled far enough to become a drag: that was a click, and the
    // selection it made on press is all it does.
    setPendingDrag(null);

    if (draggingSpace && onSpaceMove) {
      const pos = screenToCanvas(e.clientX, e.clientY);
      const deltaX = pos.x - draggingSpace.startPos.x;
      const deltaY = pos.y - draggingSpace.startPos.y;

      // No distance check here any more: crossing DRAG_THRESHOLD_PX is what made this a drag,
      // and the old canvas-space test would swallow a real drag when zoomed in — the shape had
      // visibly followed the pointer and then snapped back on release.
      const newGeometry: ResourceGeometry = {
        type: draggingSpace.geometry.type,
        coordinates: draggingSpace.geometry.coordinates.map((coord) => ({
          x: coord.x + deltaX,
          y: coord.y + deltaY,
        })),
      };

      onSpaceMove(draggingSpace.id, newGeometry);
      setDraggingSpace(null);
    }
  };

  const handlePointerLeave = () => {
    setMousePosition(null);
    setPendingDrag(null);
    // Cancel drag if the pointer leaves canvas
    if (draggingSpace) {
      setDraggingSpace(null);
    }
    // Cancel resize if the pointer leaves canvas
    if (resizingSpace) {
      setResizingSpace(null);
    }
  };

  const handleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    // In passive mode, clicks drive selection — but only while editing. Clicking
    // a space selects it; clicking empty canvas deselects.
    if (isPassiveMode) {
      if (editEnabled && onSpaceClick) {
        const target = e.target as HTMLElement;
        const spaceElement = target.closest("[data-space-id]");
        onSpaceClick(spaceElement?.getAttribute("data-space-id") ?? null);
      }
      return;
    }

    const point = screenToCanvas(e.clientX, e.clientY);

    if (drawingMode === "rectangle") {
      if (drawingPoints.length === 0) {
        // First point
        setDrawingPoints([point]);
      } else if (drawingPoints.length === 1) {
        // Second point - complete rectangle
        const geometry: ResourceGeometry = {
          type: "rectangle",
          coordinates: [drawingPoints[0], point],
        };
        onDrawingComplete(geometry);
        setDrawingPoints([]);
        setMousePosition(null);
      }
    } else if (drawingMode === "circle") {
      if (drawingPoints.length === 0) {
        // The centre. The rim follows on the next click, and the radius is the gap.
        setDrawingPoints([point]);
      } else if (drawingPoints.length === 1) {
        onDrawingComplete({ type: "circle", coordinates: [drawingPoints[0], point] });
        setDrawingPoints([]);
        setMousePosition(null);
      }
    } else if (drawingMode === "polygon") {
      setDrawingPoints([...drawingPoints, point]);
    }
  };

  const handleContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!onSpaceContextMenu) return;
    const shape = (e.target as HTMLElement).closest("[data-space-id]");
    const resourceId = shape?.getAttribute("data-space-id");
    // Only swallow the browser menu over an actual shape. Suppressing it across the whole
    // floorplan would take away reload, inspect and back for no gain.
    if (!resourceId) return;
    e.preventDefault();
    onSpaceContextMenu(resourceId, { x: e.clientX, y: e.clientY });
  };

  const handleDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (drawingMode === "polygon" && drawingPoints.length >= 3) {
      e.preventDefault();
      // Complete polygon (don't add the double-click point)
      const geometry: ResourceGeometry = {
        type: "polygon",
        coordinates: drawingPoints,
      };
      onDrawingComplete(geometry);
      setDrawingPoints([]);
      setMousePosition(null);
      return;
    }

    // Double-clicking a space opens its detail dialog — works in view or edit mode.
    if (drawingMode === "none" && onSpaceDoubleClick) {
      const target = e.target as HTMLElement;
      const resourceId = target.closest("[data-space-id]")?.getAttribute("data-space-id");
      if (resourceId) onSpaceDoubleClick(resourceId);
    }
  };

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    if (drawingMode !== "none") {
      onDrawingCancel();
      setDrawingPoints([]);
      setMousePosition(null);
    } else if (editEnabled) {
      // Deselect the active space
      onSpaceClick?.(null);
    }
  }, [drawingMode, onDrawingCancel, editEnabled, onSpaceClick]);

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  const canvasWidth = floorplanDimensions?.width || 800;
  const canvasHeight = floorplanDimensions?.height || 600;
  const effectiveScale = (baseScale ?? 1) * zoom;
  const isScaleReady = baseScale !== null;

  function getCanvasCursor(): string {
    if (resizingSpace || draggingSpace) return "grabbing";
    if (drawingMode === "none") return "default";
    return "crosshair";
  }

  return (
    <div ref={containerRef} className={cn("relative overflow-auto bg-muted/30", className)}>
      {/* Wrapper for proper scroll area sizing - hidden until scale is calculated */}
      <div
        style={{
          width: isScaleReady ? `${canvasWidth * effectiveScale}px` : '100%',
          height: isScaleReady ? `${canvasHeight * effectiveScale}px` : '100%',
          position: 'relative',
          opacity: isScaleReady ? 1 : 0,
          transition: 'opacity 0.15s ease-in-out',
        }}
      >
        {/* Scaled container */}
        <div
          ref={canvasRef}
          style={{
            transform: `scale(${effectiveScale})`,
            transformOrigin: "top left",
            width: `${canvasWidth}px`,
            height: `${canvasHeight}px`,
            position: 'absolute',
            top: 0,
            left: 0,
            cursor: getCanvasCursor(),
            // While shapes can be drawn or moved, a touch drag edits instead of scrolling.
            touchAction: editEnabled || !isPassiveMode ? "none" : undefined,
          }}
          onClick={handleClick}
          onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
          // Pointer, not mouse, events: a tablet's pen and finger get the same edit tools.
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
        >
        {/* Floorplan background - use SVG image for perfect alignment */}
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none"
          viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
          preserveAspectRatio="none"
        >
          {floorplanUrl && (
            <image
              href={floorplanUrl}
              x="0"
              y="0"
              width={canvasWidth}
              height={canvasHeight}
              opacity="0.5"
              preserveAspectRatio="none"
            />
          )}
        </svg>

        {/* SVG overlay for drawing */}
        <svg
          className="absolute inset-0 w-full h-full"
          viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
          preserveAspectRatio="none"
        >
          {/* Existing spaces */}
          {existingSpaces.map((space) => {
            // Show preview position if being dragged
            if (
              draggingSpace?.id === space.id &&
              mousePosition
            ) {
              const deltaX = mousePosition.x - draggingSpace.startPos.x;
              const deltaY = mousePosition.y - draggingSpace.startPos.y;

              const previewGeometry: ResourceGeometry = {
                type: draggingSpace.geometry.type,
                coordinates: draggingSpace.geometry.coordinates.map(
                  (coord) => ({
                    x: coord.x + deltaX,
                    y: coord.y + deltaY,
                  }),
                ),
              };

              const previewSpace = { ...space, geometry: previewGeometry };
              return (
                <SpaceShapeSvg
                  key={space.id}
                  space={previewSpace}
                  isDragging={true}
                  editEnabled={editEnabled}
                  selectedResourceId={selectedResourceId}
                  resizePreview={null}
                  spaceColors={spaceColors}
                />
              );
            }

            // Only the actively-resizing shape gets the live pointer; every other
            // shape receives `null`, so memoized shapes skip re-rendering mid-gesture.
            const resizePreview =
              resizingSpace?.id === space.id && mousePosition
                ? { handleIndex: resizingSpace.handleIndex, mousePosition }
                : null;

            return (
              <SpaceShapeSvg
                key={space.id}
                space={space}
                editEnabled={editEnabled}
                selectedResourceId={selectedResourceId}
                resizePreview={resizePreview}
                spaceColors={spaceColors}
              />
            );
          })}

          {/* Drawing preview */}
          <DrawingPreviewSvg
            drawingMode={drawingMode}
            drawingPoints={drawingPoints}
            mousePosition={mousePosition}
          />
        </svg>
        </div>
      </div>

      <CanvasInstructions
        isPassiveMode={isPassiveMode}
        drawingMode={drawingMode}
        drawingPoints={drawingPoints}
      />
    </div>
  );
}
