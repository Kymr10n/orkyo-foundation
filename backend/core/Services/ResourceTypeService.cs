using System.Text.Json;
using Api.Constants;
using Api.Models;
using Api.Repositories;

namespace Api.Services;

/// <summary>
/// Manages resource types. No type is built in: every row is an ordinary tenant type, whether
/// it was created by hand, instantiated from the catalog (see ResourceTypeCatalogService), or
/// survives from the era of migration-seeded built-ins. Only the key is immutable
/// (UpdateResourceTypeRequest has no Key); everything else is the tenant's to change.
/// </summary>
public interface IResourceTypeService
{
    Task<List<ResourceTypeInfo>> GetAllAsync(bool? isActive = null, CancellationToken ct = default);
    Task<ResourceTypeInfo?> GetByIdAsync(Guid id, CancellationToken ct = default);
    Task<ResourceTypeInfo> CreateAsync(CreateResourceTypeRequest request, CancellationToken ct = default);
    Task<ResourceTypeInfo?> UpdateAsync(Guid id, UpdateResourceTypeRequest request, CancellationToken ct = default);
    /// <summary>
    /// Removes a type: hard-deletes when no resources reference it, otherwise deactivates.
    /// Returns false when the type does not exist.
    /// </summary>
    Task<bool> DeleteAsync(Guid id, CancellationToken ct = default);
}

public class ResourceTypeService(
    IResourceTypeRepository typeRepository,
    IMemberResourceService memberResources,
    OrgContext orgContext) : IResourceTypeService
{
    private const string MemberResourcesNeed =
        "A type that lists the members needs directory details and cannot be placed on a floorplan";

    public async Task<List<ResourceTypeInfo>> GetAllAsync(bool? isActive = null, CancellationToken ct = default)
    {
        var types = await typeRepository.GetAllAsync(ct);
        return isActive.HasValue
            ? types.Where(t => t.IsActive == isActive.Value).ToList()
            : types;
    }

    public Task<ResourceTypeInfo?> GetByIdAsync(Guid id, CancellationToken ct = default)
        => typeRepository.GetByIdAsync(id, ct);

    public async Task<ResourceTypeInfo> CreateAsync(CreateResourceTypeRequest request, CancellationToken ct = default)
    {
        if (await typeRepository.GetByKeyAsync(request.Key, ct) is not null)
            throw new ArgumentException($"A resource type with key '{request.Key}' already exists");

        if (!request.MemberResourcesEnabled)
            return await typeRepository.CreateAsync(request, ct);

        // The switch is turned on after the row exists, through the one path that checks the
        // invariants, backfills the members and turns a second flagged type into a 409.
        if (!request.HasDirectoryProfile || request.HasGeometry)
            throw new ArgumentException(MemberResourcesNeed);
        var created = await typeRepository.CreateAsync(request with { MemberResourcesEnabled = false }, ct);
        await memberResources.EnableAndBackfillAsync(orgContext, created.Id, ct);
        return (await typeRepository.GetByIdAsync(created.Id, ct))!;
    }

    public async Task<ResourceTypeInfo?> UpdateAsync(Guid id, UpdateResourceTypeRequest request, CancellationToken ct = default)
    {
        var existing = await typeRepository.GetByIdAsync(id, ct);
        if (existing is null) return null;

        var turningOn = request.MemberResourcesEnabled == true && !existing.MemberResourcesEnabled;
        var turningOff = request.MemberResourcesEnabled == false && existing.MemberResourcesEnabled;
        var staysOn = existing.MemberResourcesEnabled && request.MemberResourcesEnabled != false;
        // The CHECK constraint (migration 2060) is the backstop; this is the 400 instead of a 500.
        if ((turningOn || staysOn) && (request.HasDirectoryProfile == false || request.HasGeometry == true))
            throw new ArgumentException(MemberResourcesNeed);

        if (!turningOn && !turningOff)
            return await typeRepository.UpdateAsync(id, request, ct);

        // The switch itself goes through the member resource service; the other fields first,
        // because the dialog may turn directory details on in the same save.
        await typeRepository.UpdateAsync(id, request with { MemberResourcesEnabled = null }, ct);
        if (turningOn)
            await memberResources.EnableAndBackfillAsync(orgContext, id, ct);
        else
            await memberResources.DisableAsync(orgContext, id, ct);
        return await typeRepository.GetByIdAsync(id, ct);
    }

    public async Task<bool> DeleteAsync(Guid id, CancellationToken ct = default)
    {
        var existing = await typeRepository.GetByIdAsync(id, ct);
        if (existing is null) return false;

        // Deleting a type still in use would orphan its resources, or trip the ON DELETE
        // RESTRICT from request_target_resource_types and surface a raw 23503. Retire it
        // instead — a request that still asks for this type keeps a meaningful target.
        if (await typeRepository.CountResourcesAsync(id, ct) > 0
            || await typeRepository.CountRequestTargetsAsync(id, ct) > 0)
        {
            await typeRepository.UpdateAsync(id, new UpdateResourceTypeRequest { IsActive = false }, ct);
            return true;
        }

        return await typeRepository.DeleteAsync(id, ct);
    }

}
