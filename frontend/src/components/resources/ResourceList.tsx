import { useMemo, useState } from 'react';
import { Activity, Building2, CalendarDays, Pencil, Plus, Sliders, Trash2 } from 'lucide-react';
import { Button } from '@foundation/src/components/ui/button';
import { StatusBadge } from '@foundation/src/components/ui/status-badge';
import { MemberBadge } from './MemberBadge';
import { OrkyoDataTable, type ColumnDef } from '@foundation/src/components/ui/OrkyoDataTable';
import { ConfirmDialog } from '@foundation/src/components/ui/ConfirmDialog';
import { RowActions } from '@foundation/src/components/ui/RowActions';
import { ResourceEditDialog } from './ResourceEditDialog';
import { ResourceAvatar } from './ResourceAvatar';
import { resourceTypeIcon } from './resource-type-icon';
import { ResourceScheduleDialog } from './ResourceScheduleDialog';
import { ResourceCapabilitiesEditor } from './ResourceCapabilitiesEditor';
import { MoveResourceSiteDialog } from './MoveResourceSiteDialog';
import { getResource, type ResourceInfo } from '@foundation/src/lib/api/resources-api';
import { useEditQueryParam } from '@foundation/src/hooks/useEditQueryParam';
import { useUiActionsStore } from '@foundation/src/store/ui-actions-store';
import { useDeleteResource, useResourcesOfType } from '@foundation/src/hooks/useResources';
import { useCanEdit } from '@foundation/src/hooks/usePermissions';
import { useIsMultiSite } from '@foundation/src/hooks/useSites';
import type { ResourceTypeInfo } from '@foundation/src/lib/api/resource-types-api';
import { useTableUrlState } from '@foundation/src/hooks/useTableUrlState';
import { useResourceTransfer } from '@foundation/src/hooks/useResourceTransfer';
import { useLookupFieldLabels } from '@foundation/src/hooks/useLookupFieldLabels';
import { CAPABILITY_LABELS } from '@foundation/src/constants/resource-type-key';
import { useSiteStore } from '@foundation/src/store/site-store';

/** Stable identity so the transfer hook's memo doesn't churn while loading. */
const EMPTY_RESOURCES: ResourceInfo[] = [];

/** A resource with its directory lookups resolved to names, so columns sort and filter on what
 *  the reader sees rather than on a row id. */
type ResourceRow = ResourceInfo & { jobTitle: string; department: string };

/** The organization lookups a directory type gets columns for. Seeded by migration 1820. */
const DIRECTORY_LOOKUP_KEYS = ['job_title', 'department'] as const;


interface ResourceListProps {
  resourceType: ResourceTypeInfo;
}

/**
 * List/create/edit for any resource type, with the same per-row reach the dedicated Spaces
 * and People pages have: criterion values, absences and deactivation. A tenant-defined type
 * is not a second-class citizen — the only thing it lacks is a bespoke page.
 */
export function ResourceList({ resourceType }: ResourceListProps) {
  const canEdit = useCanEdit();
  const isMultiSite = useIsMultiSite();
  // Scoped by the top-bar site picker, like the board and the requests list. The backend reads
  // site membership as "home site, or the site it is currently assigned to", so a resource with
  // neither is not listed under any site — pick "All sites" to see it.
  const selectedSiteId = useSiteStore((state) => state.selectedSiteId);
  const [editing, setEditing] = useState<ResourceInfo | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [removing, setRemoving] = useState<ResourceInfo | null>(null);
  const [capabilitiesFor, setCapabilitiesFor] = useState<ResourceInfo | null>(null);
  const [scheduleFor, setScheduleFor] = useState<ResourceInfo | null>(null);
  const [movingSite, setMovingSite] = useState<ResourceInfo | null>(null);


  const {
    data: resources,
    isLoading,
    error,
    refetch,
  } = useResourcesOfType(resourceType.key, selectedSiteId);

  // A directory type shows email beside the two organization lookups every person carries. Those
  // two are custom fields since 1820, so their labels come from the shared resolver rather than
  // from anything person-shaped here.
  const hasDirectory = resourceType.hasDirectoryProfile;
  const typeIcon = resourceTypeIcon(resourceType.icon);
  const list = resources?.items ?? EMPTY_RESOURCES;

  // `?edit=<id>` deep links: global search and the QR status sheet. The list is scoped by site,
  // so an id it does not hold is fetched — and only opened when it is this page's type.
  useEditQueryParam(list, setEditing, {
    ready: !isLoading && canEdit,
    resolveMissing: (id) => getResource(id).then((r) => (r.resourceTypeKey === resourceType.key ? r : null)),
  });
  const openResourceStatus = useUiActionsStore((s) => s.openResourceStatus);
  const lookupLabels = useLookupFieldLabels(
    hasDirectory ? resourceType.id : undefined,
    list,
    DIRECTORY_LOOKUP_KEYS,
  );

  const rows = useMemo<ResourceRow[]>(() => {
    if (!hasDirectory) return list as ResourceRow[];
    return list.map((r) => ({
      ...r,
      jobTitle: lookupLabels[r.id]?.job_title ?? '',
      department: lookupLabels[r.id]?.department ?? '',
    }));
  }, [list, hasDirectory, lookupLabels]);

  useResourceTransfer(resourceType, resources?.items ?? EMPTY_RESOURCES);

  const deleteMutation = useDeleteResource(resourceType);

  const label = resourceType.displayName;
  // People call their criterion values "skills"; every other type calls them capabilities.
  const capabilityLabel = CAPABILITY_LABELS[resourceType.key];

  // Shared by the desktop table cell and the phone card, so both surfaces expose the same
  // reach — an action available on one but not the other is the bug this avoids.
  const renderActions = (r: ResourceInfo) => (
    <RowActions
      triggerLabel={`Actions for ${r.name}`}
      actions={[
        { label: `Edit ${label}`, icon: Pencil, onSelect: () => setEditing(r), disabled: !canEdit },
        // Read-only, so every role gets it — the same sheet a QR scan opens.
        { label: 'Show status', icon: Activity, onSelect: () => openResourceStatus(r.id) },
        {
          label: `Manage ${capabilityLabel?.plural ?? 'Capabilities'}`,
          icon: Sliders,
          onSelect: () => setCapabilitiesFor(r),
          disabled: !canEdit,
        },
        {
          label: 'Manage Schedule',
          icon: CalendarDays,
          onSelect: () => setScheduleFor(r),
          disabled: !canEdit,
        },
        // A placeable's site is the floorplan its shape is drawn on, so it moves with the
        // floorplan, not by changing the home site on its own.
        ...(isMultiSite && !resourceType.hasGeometry
          ? [
              {
                label: 'Move to another site',
                icon: Building2,
                onSelect: () => setMovingSite(r),
                disabled: !canEdit,
              },
            ]
          : []),
        {
          label: `Deactivate ${label}`,
          icon: Trash2,
          onSelect: () => setRemoving(r),
          disabled: !canEdit,
          destructive: true,
        },
      ]}
    />
  );

  const columns: ColumnDef<ResourceRow>[] = [
    {
      accessorKey: 'name',
      header: 'Name',
      meta: { filter: { type: 'text' } },
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          {resourceType.photosEnabled && (
            <ResourceAvatar
              resourceId={row.original.id}
              photoChecksum={row.original.photoChecksum}
              icon={typeIcon}
              size="sm"
            />
          )}
          <span className="font-medium">{row.original.name}</span>
          {row.original.linkedUserId && <MemberBadge />}
          {!row.original.isActive && <StatusBadge status="inactive" label="Inactive" />}
        </div>
      ),
    },
    ...(hasDirectory
      ? ([
          {
            accessorKey: 'email',
            header: 'Email',
            meta: { filter: { type: 'text' } },
            cell: ({ row }) => (
              <span className="text-muted-foreground">{row.original.email || '-'}</span>
            ),
          },
          {
            accessorKey: 'jobTitle',
            header: 'Job Title',
            meta: { filter: { type: 'enum' } },
            cell: ({ row }) => row.original.jobTitle || '-',
          },
          {
            accessorKey: 'department',
            header: 'Department',
            meta: { filter: { type: 'enum' } },
            cell: ({ row }) => row.original.department || '-',
          },
        ] as ColumnDef<ResourceRow>[])
      : []),
    {
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      size: 100,
      cell: ({ row }) => renderActions(row.original),
    },
  ];

  const renderCard = (r: ResourceRow) => {
    const subtitle = [r.jobTitle, r.department].filter(Boolean).join(' · ');
    return (
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium">{r.name}</span>
            {r.linkedUserId && <MemberBadge />}
            {!r.isActive && <StatusBadge status="inactive" label="Inactive" />}
          </div>
          {hasDirectory && (
            <>
              <p className="truncate text-sm text-muted-foreground">{r.email || '-'}</p>
              <p className="truncate text-xs text-muted-foreground">{subtitle || '-'}</p>
            </>
          )}
        </div>
        {renderActions(r)}
      </div>
    );
  };

  const errorMsg =
    error instanceof Error
      ? error.message
      : error
        ? `Failed to load ${resourceType.displayName.toLowerCase()}`
        : null;

  // Header sort/filter state lives in the URL: bookmarkable, shareable, Back-safe.
  const tableUrlState = useTableUrlState('resources', columns);

  return (
    <div className="space-y-2 md:space-y-4">
      {/* No heading: ResourcesPage already titles the page with this type's plural name and
          its description. Matches the Groups tab, which is just its Add button. */}
      <div className="flex justify-end">
        {canEdit && (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Add {resourceType.displayName}
          </Button>
        )}
      </div>

      <OrkyoDataTable
        {...tableUrlState}
        // Opening the editor is what a row is for; the action menu stops propagation so its
        // own items still win. Viewers get no row click — the dialog would be read-only.
        onRowClick={canEdit ? (r) => setEditing(r) : undefined}
        columns={columns}
        data={rows}
        isLoading={isLoading}
        error={errorMsg}
        onRetry={() => void refetch()}
        emptyMessage={`No ${resourceType.displayName.toLowerCase()} recorded yet.`}
        renderCard={renderCard}
      />

      <ResourceEditDialog
        resourceType={resourceType}
        resource={null}
        open={createOpen}
        onOpenChange={setCreateOpen}
      />
      {editing && (
        <ResourceEditDialog
          resourceType={resourceType}
          resource={editing}
          open={!!editing}
          onOpenChange={(open) => !open && setEditing(null)}
        />
      )}

      {capabilitiesFor && (
        <ResourceCapabilitiesEditor
          open={!!capabilitiesFor}
          onOpenChange={(open) => !open && setCapabilitiesFor(null)}
          resourceId={capabilitiesFor.id}
          resourceName={capabilitiesFor.name}
          resourceTypeKey={resourceType.key}
          valueLabel={capabilityLabel}
          entityLabel={label.toLowerCase()}
        />
      )}

      {scheduleFor && (
        <ResourceScheduleDialog
          open={!!scheduleFor}
          onOpenChange={(open) => !open && setScheduleFor(null)}
          resourceId={scheduleFor.id}
          resourceName={scheduleFor.name}
          allocationMode={scheduleFor.allocationMode}
        />
      )}

      {movingSite && (
        <MoveResourceSiteDialog
          resource={movingSite}
          open
          onOpenChange={(open) => !open && setMovingSite(null)}
        />
      )}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Deactivate "${removing?.name}"?`}
        description="It stops appearing in planning. Existing assignments are kept."
        confirmLabel="Deactivate"
        destructive
        isPending={deleteMutation.isPending}
        onConfirm={() => {
          if (removing) deleteMutation.mutate(removing.id, { onSuccess: () => setRemoving(null) });
        }}
      />
    </div>
  );
}
