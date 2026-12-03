import { CreateSpaceDialog } from "@foundation/src/components/requests/CreateSpaceDialog";
import { PlaceDrawnShapeDialog } from "@foundation/src/components/spaces/PlaceDrawnShapeDialog";
import { FloorplanUploadDialog } from "@foundation/src/components/requests/FloorplanUploadDialog";
import { SpaceDrawingCanvas } from "@foundation/src/components/requests/SpaceDrawingCanvas";
import { ZoomControls } from "@foundation/src/components/requests/plan/ZoomControls";
import { useAnchoredZoom } from "@foundation/src/hooks/useAnchoredZoom";
import { Button } from "@foundation/src/components/ui/button";
import { Separator } from "@foundation/src/components/ui/separator";
import { deleteFloorplan, type FloorplanMetadata } from "@foundation/src/lib/api/floorplan-api";
import { useSiteFloorplan } from "@foundation/src/hooks/useSpaces";
import { useInvalidateFloorplanViewData } from "@foundation/src/hooks/useFloorplan";
import { cn } from "@foundation/src/lib/utils";
import { useCanEdit } from "@foundation/src/hooks/usePermissions";
import { useResourceTypes } from "@foundation/src/hooks/useResourceTypes";
import { RESOURCE_TYPE_KEY } from "@foundation/src/constants/resource-type-key";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@foundation/src/components/ui/select";
import { useBreakpoint } from "@foundation/src/hooks/useBreakpoint";
import type {
  CreateResourceRequest,
  ResourceInfo,
} from "@foundation/src/lib/api/resources-api";
import type { DrawingMode, ResourceGeometry } from "@foundation/src/types/geometry";
import {
  Check,
  Circle,
  Copy,
  MapPin,
  Pencil,
  Pentagon,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@foundation/src/components/ui/ConfirmDialog";
import { ResourceEditDialog } from "@foundation/src/components/resources/ResourceEditDialog";
import {
  usePlaceableResources,
  useCreatePlaceableResource,
  useMovePlaceableResource,
  useDeletePlaceableResource,
} from "@foundation/src/hooks/usePlaceableResources";
import { duplicateResourceRequest } from "@foundation/src/lib/utils/duplicate-resource";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@foundation/src/components/ui/dropdown-menu";
import { useEditQueryParam } from "@foundation/src/hooks/useEditQueryParam";
import { logger } from "@foundation/src/lib/core/logger";

interface SpaceManagementPanelProps {
  siteId: string;
  className?: string;
}

export function SpaceManagementPanel({
  siteId,
  className,
}: SpaceManagementPanelProps) {
  // React Query hooks
  const { data: spaces = [], isLoading: isLoadingSpaces } = usePlaceableResources(siteId);
  // The create dialog stays open on failure and renders the message inline, so its instance
  // suppresses the toast. Duplicating from the context menu opens no dialog, so that instance
  // keeps the toast — one surface per error, and never zero.
  const createSpaceMutation = useCreatePlaceableResource(siteId, { suppressErrorToast: true });
  const duplicateSpaceMutation = useCreatePlaceableResource(siteId);
  // One mutation for both move and resize: a resize writes the same geometry through the same
  // endpoint, so a second instance of it was two names for one call.
  const moveSpaceMutation = useMovePlaceableResource(siteId);
  // The place-a-drawn-shape path is the same call with a different error surface: that dialog
  // stays open and reports inline, so its instance suppresses the toast.
  const placeShapeMutation = useMovePlaceableResource(siteId, { suppressErrorToast: true });
  const deleteSpaceMutation = useDeletePlaceableResource(siteId);

  const canEdit = useCanEdit();

  // What the next drawn shape becomes. Chosen before drawing rather than after, so the shape
  // means something the moment it exists. The resolution ladder is the one the create dialog used
  // to own — prefer the historical `space` key where the tenant kept it, else whatever the
  // tenant defined first.
  const { data: resourceTypes = [] } = useResourceTypes(true);
  const placeableTypes = resourceTypes.filter((t) => t.hasGeometry);
  const [typeKey, setTypeKey] = useState<string | null>(null);
  const activeType =
    placeableTypes.find((t) => t.key === typeKey)
    ?? placeableTypes.find((t) => t.key === RESOURCE_TYPE_KEY.SPACE)
    ?? placeableTypes[0];
  // Phone is a read-only floorplan: editing tools (delete + drawing modes) are
  // hidden; pan/zoom navigation stays. Tablet keeps the full toolset.
  const { isPhone } = useBreakpoint();
  const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
  const invalidateFloorplanViewData = useInvalidateFloorplanViewData(siteId);
  const {
    metadata: floorplanMetadata,
    blobUrl: floorplanBlobUrl,
    setMetadata: setFloorplanMetadata,
    clear: clearFloorplan,
  } = useSiteFloorplan(siteId);
  // The canvas is the one scroll owner of the plan; zoom stays anchored on what the reader looks
  // at (buttons, Ctrl/⌘ + wheel, trackpad pinch) and a right-button drag moves the view — the
  // same control the planner and the utilization view use.
  const scrollRef = useRef<HTMLDivElement>(null);
  const zoomControl = useAnchoredZoom(scrollRef, { min: 0.5, max: 3, wheel: true, pan: true });
  const [drawingMode, setDrawingMode] = useState<DrawingMode>("none");
  const [drawnGeometry, setDrawnGeometry] = useState<ResourceGeometry | null>(
    null,
  );
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [placeDialogOpen, setPlaceDialogOpen] = useState(false);
  const [deleteFloorplanOpen, setDeleteFloorplanOpen] = useState(false);
  const [isDeletingFloorplan, setIsDeletingFloorplan] = useState(false);
  const [editingSpace, setEditingSpace] = useState<ResourceInfo | null>(null);
  // The same edit dialog the resource lists use; a placeable type adds the capacity field.
  const editingSpaceType = editingSpace
    ? placeableTypes.find((t) => t.id === editingSpace.resourceTypeId) ?? null
    : null;
  const [selectedResourceId, setSelectedResourceId] = useState<string | null>(null);
  // Master edit switch — view mode (pan/zoom only) by default; protects against
  // accidental, un-undoable move/resize. Double-click-to-inspect ignores this.
  const [editEnabled, setEditEnabled] = useState(false);
  // Right-click target and where to anchor its menu, in viewport coordinates.
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [deletingSpace, setDeletingSpace] = useState<ResourceInfo | null>(null);
  // No placeable type means a drawn shape could only ever be rejected, so the tools stay off
  // rather than letting someone do the work of drawing first.
  const canDraw = canEdit && editEnabled && !!activeType;

  // Handle ?edit=<id> query param from global search. The shared hook reads and clears the
  // param itself and guards StrictMode's double-invoked mount, which this hand-rolled copy did not.
  useEditQueryParam(spaces, setEditingSpace, { ready: !isLoadingSpaces });

  const handleUploadComplete = (metadata: FloorplanMetadata) => {
    logger.debug("handleUploadComplete called with metadata:", metadata);
    setFloorplanMetadata(metadata);
  };

  const handleConfirmDeleteFloorplan = async () => {
    setIsDeletingFloorplan(true);
    try {
      await deleteFloorplan(siteId);
      await invalidateFloorplanViewData();
      clearFloorplan();
      setDeleteFloorplanOpen(false);
    } catch (error) {
      logger.error("Failed to delete floorplan:", error);
      toast.error("Failed to delete floorplan", {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setIsDeletingFloorplan(false);
    }
  };

  // Resources of the armed type that exist here but carry no shape — registered from an import
  // or from their type's list page and never drawn. The floorplan query already reads them (it
  // filters on the type's flag, not on the shape) and the canvas simply skips them, so this is a
  // filter rather than a second fetch.
  const unplacedOfActiveType = activeType
    ? spaces.filter((s) => !s.geometry && s.resourceTypeKey === activeType.key)
    : [];

  const handleDrawingComplete = (geometry: ResourceGeometry) => {
    setDrawnGeometry(geometry);
    // Asked only when there is something to ask about. With nothing waiting to be placed the
    // choice has one real answer, so the shape goes straight to the create form as it always did.
    if (unplacedOfActiveType.length > 0) {
      setPlaceDialogOpen(true);
    } else {
      setCreateDialogOpen(true);
    }
    // The tool stays armed on purpose, so laying out a row of identical stations is
    // draw-name-save repeated rather than re-arming between each. Escape disarms, as does
    // clicking the active tool again; leaving edit mode forces it off.
  };

  /**
   * Gives the drawn shape to a resource that had none.
   *
   * Geometry only, through the same mutation a drag uses: the candidates come from this site's
   * own plan query, so their home site is already this one and there is nothing else to write.
   * A resource belonging to another site is never offered — placing it here would move it, which
   * is not what drawing a shape says.
   */
  const handleAssignDrawnShape = async (resourceId: string) => {
    if (!drawnGeometry) return;
    await placeShapeMutation.mutateAsync({ resourceId, geometry: drawnGeometry });
    setPlaceDialogOpen(false);
    setDrawnGeometry(null);
    setSelectedResourceId(resourceId);
  };

  const handleCreateNewInstead = () => {
    setPlaceDialogOpen(false);
    setCreateDialogOpen(true);
  };

  const handleCancelDrawing = () => {
    setDrawingMode("none");
  };

  const handleCreateSpace = async (request: CreateResourceRequest) => {
    try {
      await createSpaceMutation.mutateAsync(request);
      setCreateDialogOpen(false);
      setDrawnGeometry(null);
    } catch (error) {
      logger.error("Failed to create space:", error);
      throw error;
    }
  };

  const handleSetDrawingMode = (mode: DrawingMode) => {
    // Clicking the armed tool disarms it — with the tool staying armed after a save, this is the
    // affordance that stops it.
    setDrawingMode((current) => (current === mode ? "none" : mode));
  };

  const handleToggleEdit = () =>
    setEditEnabled((on) => {
      const next = !on;
      if (!next) {
        setDrawingMode("none");
        setSelectedResourceId(null);
      }
      return next;
    });

  const handleEditSpaceById = (resourceId: string) => {
    const space = spaces.find((s) => s.id === resourceId);
    if (space) setEditingSpace(space);
  };

  const handleSpaceContextMenu = (resourceId: string, position: { x: number; y: number }) => {
    setContextMenu({ id: resourceId, x: position.x, y: position.y });
  };

  const contextMenuSpace = spaces.find((s) => s.id === contextMenu?.id) ?? null;

  const handleDuplicateSpace = async () => {
    if (!contextMenuSpace) return;
    setContextMenu(null);
    try {
      await duplicateSpaceMutation.mutateAsync(duplicateResourceRequest(contextMenuSpace, siteId));
    } catch (error) {
      // No dialog on this path, so the toast from meta.errorMessage is the only surface.
      logger.error("Failed to duplicate resource:", error);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingSpace) return;
    try {
      await deleteSpaceMutation.mutateAsync(deletingSpace.id);
      setDeletingSpace(null);
    } catch (error) {
      // Feedback owned by the delete hook's own onError toast (optimistic-rollback hook).
      logger.error("Failed to delete resource:", error);
    }
  };

  const handleMoveSpace = async (
    resourceId: string,
    newGeometry: ResourceGeometry,
  ) => {
    try {
      await moveSpaceMutation.mutateAsync({ resourceId, geometry: newGeometry });
    } catch (error) {
      // Feedback owned by the move mutation's meta.errorMessage (central MutationCache).
      logger.error("Failed to move resource:", error);
    }
  };

  const handleResizeSpace = async (
    resourceId: string,
    newGeometry: ResourceGeometry,
  ) => {
    try {
      await moveSpaceMutation.mutateAsync({ resourceId, geometry: newGeometry });
    } catch (error) {
      // Feedback owned by the move mutation's meta.errorMessage (central MutationCache).
      logger.error("Failed to resize resource:", error);
    }
  };

  const floorplanUrl = floorplanMetadata ? floorplanBlobUrl : null;

  return (
    <div className={cn("flex h-full min-w-0", className)}>
      {/* Floorplan Panel. min-w-0/min-h-0 + overflow-hidden: a flex item's minimum size is
          otherwise its content, and the content here is the zoomed plan — the panel would grow
          with every zoom step instead of letting the canvas scroll. */}
      <div className="min-w-0 min-h-0 flex-1 flex flex-col overflow-hidden bg-card rounded-lg border">
        {/* Header with controls. The tool groups wrap on a narrow panel: a toolbar that
            overflows takes the zoom controls out of reach, and the page clips sideways. */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b">
          <div className="flex items-center gap-2">
            <MapPin className="h-5 w-5 text-muted-foreground" />
            <h2 className="font-semibold">Floorplan</h2>
            {editEnabled && (
              <span className="text-xs font-medium text-primary">Editing</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {floorplanMetadata ? (
              <>
                {!isPhone && (
                <>
                <Button
                  variant={editEnabled ? "default" : "outline"}
                  size="sm"
                  onClick={handleToggleEdit}
                  disabled={!canEdit}
                  aria-pressed={editEnabled}
                >
                  {editEnabled ? (
                    <Check className="h-4 w-4 mr-2" />
                  ) : (
                    <Pencil className="h-4 w-4 mr-2" />
                  )}
                  {editEnabled ? "Done" : "Edit"}
                </Button>
                <Separator orientation="vertical" className="h-6" />
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setDeleteFloorplanOpen(true)}
                  disabled={!canEdit || !editEnabled}
                  title="Delete floorplan"
                  aria-label="Delete floorplan"
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
                {/* One answer is not a question — the picker only appears when the tenant has
                    defined more than one thing that can occupy area. */}
                {placeableTypes.length > 1 && (
                  <Select
                    value={activeType?.key ?? ""}
                    onValueChange={setTypeKey}
                    disabled={!canEdit || !editEnabled}
                  >
                    <SelectTrigger className="h-9 w-40" aria-label="Station type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {placeableTypes.map((type) => (
                        <SelectItem key={type.id} value={type.key}>
                          {type.displayName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleSetDrawingMode("rectangle")}
                    disabled={!canDraw}
                    title="Draw Rectangle (R)"
                    aria-label="Draw rectangle"
                    aria-pressed={drawingMode === "rectangle"}
                  >
                    <Square
                      className={cn(
                        "h-4 w-4",
                        drawingMode === "rectangle" && "text-primary",
                      )}
                    />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleSetDrawingMode("polygon")}
                    disabled={!canDraw}
                    title="Draw Polygon (P)"
                    aria-label="Draw polygon"
                    aria-pressed={drawingMode === "polygon"}
                  >
                    <Pentagon
                      className={cn(
                        "h-4 w-4",
                        drawingMode === "polygon" && "text-primary",
                      )}
                    />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleSetDrawingMode("circle")}
                    disabled={!canDraw}
                    title="Draw Circle (C)"
                    aria-label="Draw circle"
                    aria-pressed={drawingMode === "circle"}
                  >
                    <Circle
                      className={cn(
                        "h-4 w-4",
                        drawingMode === "circle" && "text-primary",
                      )}
                    />
                  </Button>
                </div>
                <Separator orientation="vertical" className="h-6" />
                </>
                )}
                <ZoomControls zoom={zoomControl} />
              </>
            ) : (
              <Button onClick={() => setUploadDialogOpen(true)} size="sm" disabled={!canEdit}>
                <Upload className="h-4 w-4 mr-2" />
                Upload Floorplan
              </Button>
            )}
          </div>
        </div>

        {/* Canvas. This wrapper is bounded (min-h-0) and does not scroll: the canvas inside is
            the scroll owner, so its scrollbars stay in view at every zoom and the anchored
            zoom moves the right offsets. */}
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 p-4",
            editEnabled && "ring-2 ring-inset ring-primary rounded-md",
          )}
        >
          {floorplanMetadata ? (
            <SpaceDrawingCanvas
              className="min-h-0 min-w-0 flex-1"
              scrollRef={scrollRef}
              floorplanUrl={floorplanUrl || undefined}
              floorplanDimensions={{
                width: floorplanMetadata.widthPx,
                height: floorplanMetadata.heightPx,
              }}
              zoom={zoomControl.zoom}
              drawingMode={drawingMode}
              onDrawingComplete={handleDrawingComplete}
              onDrawingCancel={handleCancelDrawing}
              existingSpaces={spaces}
              editEnabled={canEdit && !isPhone && editEnabled}
              selectedResourceId={selectedResourceId || undefined}
              onSpaceClick={setSelectedResourceId}
              onSpaceDoubleClick={canEdit && !isPhone ? handleEditSpaceById : undefined}
          onSpaceContextMenu={canEdit && !isPhone ? handleSpaceContextMenu : undefined}
              onSpaceMove={canEdit && !isPhone ? (id, geometry) => void handleMoveSpace(id, geometry) : undefined}
              onSpaceResize={canEdit && !isPhone ? (id, geometry) => void handleResizeSpace(id, geometry) : undefined}
            />
          ) : (
            <div className="flex items-center justify-center h-full text-muted-foreground">
              <div className="text-center">
                <MapPin className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p className="text-sm mb-2">No floorplan uploaded</p>
                <Button onClick={() => setUploadDialogOpen(true)} size="sm">
                  <Upload className="h-4 w-4 mr-2" />
                  Upload Floorplan
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Dialogs */}
        <FloorplanUploadDialog
          siteId={siteId}
          open={uploadDialogOpen}
          onOpenChange={setUploadDialogOpen}
          onUploadComplete={handleUploadComplete}
        />

        {/* Anchored at the pointer via a zero-size fixed trigger. The canvas is an SVG overlay
            with delegated hit-testing, so there is no per-shape element to hang a menu off — and a
            context-menu primitive would mean a new peer dependency in three repos for two items. */}
        {contextMenu && contextMenuSpace && (
          <DropdownMenu open onOpenChange={(open) => !open && setContextMenu(null)}>
            <DropdownMenuTrigger asChild>
              <span
                aria-hidden
                style={{
                  position: "fixed",
                  left: contextMenu.x,
                  top: contextMenu.y,
                  width: 0,
                  height: 0,
                }}
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => void handleDuplicateSpace()}>
                <Copy className="mr-2 h-4 w-4" />
                Duplicate
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onSelect={() => {
                  setDeletingSpace(contextMenuSpace);
                  setContextMenu(null);
                }}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <ConfirmDialog
          open={!!deletingSpace}
          onOpenChange={(open) => !open && setDeletingSpace(null)}
          title="Delete station"
          description={`Delete "${deletingSpace?.name ?? ""}"? It stops appearing on the floorplan and in the grid, but its assignment history is kept.`}
          confirmLabel="Delete"
          destructive
          isPending={deleteSpaceMutation.isPending}
          onConfirm={handleConfirmDelete}
        />

        {/* Both conditions hold by construction — drawing requires an armed type — and gating on
            them here removes the dead space-key fallbacks the dialog used to carry. */}
        {drawnGeometry && activeType && (
          <PlaceDrawnShapeDialog
            open={placeDialogOpen}
            onOpenChange={(next) => {
              setPlaceDialogOpen(next);
              // Dismissing the choice discards the shape rather than leaving it half-committed.
              if (!next) setDrawnGeometry(null);
            }}
            candidates={unplacedOfActiveType}
            resourceTypeLabel={activeType.displayName}
            onAssign={handleAssignDrawnShape}
            onCreateNew={handleCreateNewInstead}
          />
        )}
        {drawnGeometry && activeType && (
          <CreateSpaceDialog
            open={createDialogOpen}
            onOpenChange={setCreateDialogOpen}
            geometry={drawnGeometry}
            resourceTypeKey={activeType.key}
            resourceTypeId={activeType.id}
            resourceTypeLabel={activeType.displayName}
            onSubmit={handleCreateSpace}
            siteId={siteId}
          />
        )}
        {editingSpace && editingSpaceType && (
          <ResourceEditDialog
            resourceType={editingSpaceType}
            resource={editingSpace}
            open={!!editingSpace}
            onOpenChange={(open) => !open && setEditingSpace(null)}
          />
        )}

        <ConfirmDialog
          open={deleteFloorplanOpen}
          onOpenChange={setDeleteFloorplanOpen}
          title="Delete floorplan"
          description="Are you sure you want to delete the floorplan image?"
          confirmLabel="Delete"
          destructive
          isPending={isDeletingFloorplan}
          onConfirm={handleConfirmDeleteFloorplan}
        />
      </div>
    </div>
  );
}
