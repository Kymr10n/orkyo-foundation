import { Checkbox } from '@foundation/src/components/ui/checkbox';
import { FormDialog } from '@foundation/src/components/ui/FormDialog';
import { Input } from '@foundation/src/components/ui/input';
import { Label } from '@foundation/src/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@foundation/src/components/ui/select';
import { Textarea } from '@foundation/src/components/ui/textarea';
import type { ResourceInfo } from '@foundation/src/lib/api/resources-api';
import { useEntityFormDialog } from '@foundation/src/hooks/useEntityFormDialog';
import { useSaveResource } from '@foundation/src/hooks/useResources';
import { useIsMultiSite, useSites } from '@foundation/src/hooks/useSites';
import { useSiteStore } from '@foundation/src/store/site-store';
import { ALLOCATION_MODE } from '@foundation/src/constants/allocation-mode';
import type { ResourceTypeInfo } from '@foundation/src/lib/api/resource-types-api';
import type { CustomFieldValue } from '@foundation/src/lib/api/resource-custom-fields-api';
import { useResourceCustomFieldForm } from '@foundation/src/hooks/useResourceCustomFieldForm';
import { ErrorAlert } from '@foundation/src/components/ui/ErrorAlert';
import { CustomFieldInput } from './CustomFieldInput';
import { MemberBadge } from './MemberBadge';
import { ResourceDirectoryFields, type DirectoryFormValues } from './ResourceDirectoryFields';
import { ResourceScanCodesSection } from './ResourceScanCodesSection';
import { ResourcePhotoSection } from './ResourcePhotoSection';
import { isValidEmail } from '@foundation/src/lib/utils/validation';

interface ResourceEditDialogProps {
  resourceType: ResourceTypeInfo;
  resource: ResourceInfo | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface FormState extends DirectoryFormValues {
  name: string;
  description: string;
  externalReference: string;
  allocationMode: string;
  baseAvailabilityPercent: number;
  /** Empty string = unset. Select cannot hold an empty value, hence the sentinel below. */
  homeSiteId: string;
  crossSiteAllowed: boolean;
  /** Concurrent occupants. Edited and sent only for a placeable type. */
  capacity: number;
  /**
   * The resource's whole custom-field document, not just the fields on screen. Values for
   * retired fields ride along untouched, because a save replaces the document wholesale and
   * anything left out of it is discarded.
   */
  customFields: Record<string, CustomFieldValue>;
}

/** Radix Select rejects an empty item value, so "no home site" needs a stand-in. */
const SITE_UNSET = '__unset_site__';

export function ResourceEditDialog({
  resourceType,
  resource,
  open,
  onOpenChange,
}: ResourceEditDialogProps) {
  const { data: sites = [] } = useSites();
  const isMultiSite = useIsMultiSite();
  const selectedSiteId = useSiteStore((state) => state.selectedSiteId);
  // A placeable resource is anchored: its shape belongs to one floorplan, and scheduling
  // rules pick the first resource that cannot travel to decide where work happens. So
  // "available for other sites" is not a choice for these types — the server rejects the
  // combination outright — and offering the checkbox only produces an unexplained 400.
  const isPlaceable = resourceType.hasGeometry;
  // Directory types carry email, job title, department and notes. The backend holds them on the
  // generic resource contract and rejects them for any other type, so the flag gates both.
  const hasDirectory = resourceType.hasDirectoryProfile;

  const customFields = useResourceCustomFieldForm(resourceType.id, open);

  const mutation = useSaveResource(resourceType);
  const { form, set, isDirty, error, submit, isSubmitting } = useEntityFormDialog({
    open,
    onOpenChange,
    entity: resource,
    emptyForm: () => ({
      name: '',
      description: '',
      externalReference: '',
      // Exclusive matches the default for physical, one-at-a-time resources.
      allocationMode: ALLOCATION_MODE.EXCLUSIVE,
      baseAvailabilityPercent: 100,
      // The list that opened this dialog is scoped by the top-bar site, so a resource created
      // from it belongs there unless the user says otherwise. On a single-site tenant the Home
      // Site picker below is hidden, and this seed is the only thing that sets the site; without
      // it the row was saved with no site and listed under none.
      homeSiteId: selectedSiteId ?? '',
      crossSiteAllowed: !isPlaceable,
      capacity: 1,
      customFields: {},
      email: '',
      notes: '',
    }),
    toForm: (r: ResourceInfo): FormState => ({
      name: r.name,
      description: r.description ?? '',
      externalReference: r.externalReference ?? '',
      allocationMode: r.allocationMode ?? ALLOCATION_MODE.EXCLUSIVE,
      baseAvailabilityPercent: r.baseAvailabilityPercent ?? 100,
      homeSiteId: r.homeSiteId ?? '',
      crossSiteAllowed: isPlaceable ? false : (r.crossSiteAllowed ?? true),
      capacity: r.capacity ?? 1,
      customFields: { ...(r.customFields ?? {}) },
      email: r.email ?? '',
      notes: r.notes ?? '',
    }),
    mutation,
    toVariables: (form: FormState, r: ResourceInfo | null) => {
      const fields = {
        name: form.name,
        description: form.description || undefined,
        externalReference: form.externalReference || undefined,
        allocationMode: form.allocationMode,
        baseAvailabilityPercent: form.baseAvailabilityPercent,
        homeSiteId: form.homeSiteId || null,
        crossSiteAllowed: isPlaceable ? false : form.crossSiteAllowed,
        // Capacity is part of the placement a placeable type adds; other types have none.
        ...(isPlaceable ? { capacity: form.capacity } : {}),
        customFields: customFields.forSave(form.customFields),
        // Sent only for a directory type. The backend rejects these fields on any other type,
        // so a stray empty string would turn every save into a 400.
        ...(hasDirectory
          ? {
              email: form.email || null,
              notes: form.notes || null,
            }
          : {}),
      };
      return r ? { id: r.id, data: fields, version: r.version } : { id: null, data: fields };
    },
  });

  const setCustomField = (key: string, value: CustomFieldValue) =>
    set({ customFields: customFields.withValue(form.customFields, key, value) });

  const emailInvalid = hasDirectory && !!form.email && !isValidEmail(form.email);
  const canSubmit =
    form.name.trim().length > 0 && customFields.isSatisfied(form.customFields) && !emailInvalid;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      // A list field renders a full data table and a lookup renders a picker of multi-column
      // rows; neither fits the default form width, and both end up wrapping or scrolling
      // sideways inside the dialog. Widen only for the types that have one: most resource types
      // do not, and a permanently wide dialog leaves single-column inputs stranded across 720px.
      // `xl` matches ResourceTypeCustomFieldsDialog, the other table.
      //
      // Both types, not just `list`: the directory types bind department and job title as
      // `list_lookup` (ResourceTypeCatalogService.EnsureDirectoryLookupFieldsAsync), so a Person
      // form carried two row pickers at the narrow width and read as a cramped stack of boxes.
      size={customFields.fields.some((f) => f.dataType === 'list' || f.dataType === 'list_lookup')
        ? 'xl'
        : 'md'}
      title={
        <span className="flex items-center gap-2">
          {resource ? `Edit ${resourceType.displayName}` : `New ${resourceType.displayName}`}
          {resource?.linkedUserId && <MemberBadge />}
        </span>
      }
      description={resourceType.description || undefined}
      srOnlyDescription={!resourceType.description}
      onSubmit={() => {
        if (canSubmit) submit();
      }}
      isSubmitting={isSubmitting}
      submitLabel="Save"
      submitDisabled={!canSubmit}
      error={error}
      dirty={isDirty}
    >
      {/* A photo is an asset of the resource, so there is nothing to attach it to while creating. */}
      {resource && resourceType.photosEnabled && (
        <ResourcePhotoSection resource={resource} resourceType={resourceType} />
      )}

      <div className="space-y-2">
        <Label htmlFor="resource-name">Name</Label>
        <Input
          id="resource-name"
          value={form.name}
          onChange={(e) => set({ name: e.target.value })}
          maxLength={255}
          autoFocus
          required
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="resource-description">Description</Label>
        <Textarea
          id="resource-description"
          value={form.description}
          onChange={(e) => set({ description: e.target.value })}
          maxLength={2000}
          rows={3}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="resource-external-ref">External reference</Label>
        <Input
          id="resource-external-ref"
          value={form.externalReference}
          onChange={(e) => set({ externalReference: e.target.value })}
          maxLength={255}
          placeholder="Asset tag, serial number, ERP id…"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor="resource-allocation">Allocation Mode</Label>
          <Select
            value={form.allocationMode}
            onValueChange={(v) => set({ allocationMode: v })}
          >
            <SelectTrigger id="resource-allocation">
              <SelectValue placeholder="Select allocation mode" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALLOCATION_MODE.EXCLUSIVE}>Exclusive</SelectItem>
              <SelectItem value={ALLOCATION_MODE.FRACTIONAL}>Fractional</SelectItem>
              {/* Counts bookings against the capacity, which only a placeable type has. */}
              {isPlaceable && (
                <SelectItem value={ALLOCATION_MODE.CONCURRENT_CAPACITY}>Concurrent Capacity</SelectItem>
              )}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="resource-availability">Base Availability (%)</Label>
          <Input
            id="resource-availability"
            type="number"
            value={form.baseAvailabilityPercent}
            onChange={(e) => set({ baseAvailabilityPercent: Number(e.target.value) })}
            min={0}
            max={100}
          />
        </div>
      </div>

      {isPlaceable && (
        <div className="space-y-2">
          <Label htmlFor="resource-capacity">Capacity</Label>
          <Input
            id="resource-capacity"
            type="number"
            min={1}
            value={form.capacity}
            onChange={(e) => set({ capacity: Math.max(1, parseInt(e.target.value) || 1) })}
          />
          <p className="text-xs text-muted-foreground">
            {form.allocationMode === ALLOCATION_MODE.CONCURRENT_CAPACITY
              ? "How many bookings can overlap (e.g., 5 for a hot desk area with 5 desks)"
              : "Seats or places. Bookings can overlap up to this number only with Concurrent Capacity."}
          </p>
        </div>
      )}

      {/* Home site is the administrative anchor and the idle-time location; where the
          resource actually is at a point in time is derived from its assignments. Only
          meaningful once a tenant has more than one site. */}
      {isMultiSite && (
        <>
          <div className="space-y-2">
            <Label htmlFor="resource-home-site">Home Site</Label>
            <Select
              value={form.homeSiteId || SITE_UNSET}
              onValueChange={(v) => set({ homeSiteId: v === SITE_UNSET ? '' : v })}
            >
              <SelectTrigger id="resource-home-site">
                <SelectValue placeholder="Unset" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SITE_UNSET}>
                  <span className="text-muted-foreground">Unset</span>
                </SelectItem>
                {sites.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {isPlaceable ? (
            <p className="text-muted-foreground text-sm">
              {resourceType.displayNamePlural} are placed on a floorplan, so they belong to
              their site and cannot be used at another one.
            </p>
          ) : (
            <div className="flex items-center gap-2">
              <Checkbox
                id="resource-cross-site"
                checked={form.crossSiteAllowed}
                onCheckedChange={(c) => set({ crossSiteAllowed: !!c })}
              />
              <Label htmlFor="resource-cross-site" className="cursor-pointer text-sm">
                Available for other sites
              </Label>
            </div>
          )}
        </>
      )}

      {hasDirectory && (
        <ResourceDirectoryFields value={form} onChange={(patch) => set(patch)} />
      )}

      {emailInvalid && <ErrorAlert message="Email address is not valid." />}

      {customFields.isError && (
        <ErrorAlert message="Could not load this type's custom fields. Close and reopen to try again — saving is blocked until they load, so nothing required is missed." />
      )}

      {customFields.fields.length > 0 && (
        <div className="space-y-4 border-t pt-4">
          {customFields.fields.map((field) => (
            <CustomFieldInput
              key={field.id}
              field={field}
              value={customFields.valueOf(field, form.customFields)}
              onChange={(value) => setCustomField(field.key, value)}
              // Null while creating: a list field's rows hang off the resource, so there is
              // nowhere to put them until it exists.
              resourceId={resource?.id ?? null}
            />
          ))}
        </div>
      )}

      {/* Codes hang off the resource, so there is nothing to link while creating it. */}
      {resource && resourceType.scanCodesEnabled && <ResourceScanCodesSection resourceId={resource.id} />}
    </FormDialog>
  );
}
