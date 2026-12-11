using Api.Repositories;
using Api.Services.Caching;

namespace Api.Services;

/// <summary>
/// The switch "Members are listed here" and a member leaving, for the type service, the
/// membership writes of both editions and the SaaS control plane. The request path itself is
/// <see cref="ITenantUserService.EnsureMemberAsync"/>; the SQL is <see cref="IMemberResourceRepository"/>.
/// </summary>
public interface IMemberResourceService
{
    /// <inheritdoc cref="IMemberResourceRepository.EnableAndBackfillAsync"/>
    Task EnableAndBackfillAsync(OrgContext org, Guid resourceTypeId, CancellationToken ct = default);

    /// <inheritdoc cref="IMemberResourceRepository.DisableAsync"/>
    Task DisableAsync(OrgContext org, Guid resourceTypeId, CancellationToken ct = default);

    /// <summary>
    /// A member removed from the tenant: their resource of the flagged type is deactivated and
    /// unlinked, and the request pipeline forgets that it synced them, so a re-add syncs at once
    /// instead of waiting out the cache TTL.
    /// </summary>
    Task UnlinkAsync(Guid tenantId, Guid userId, CancellationToken ct = default);

    /// <inheritdoc cref="IMemberResourceRepository.FindLinksAsync"/>
    Task<Dictionary<Guid, MemberResourceLink>> FindLinksAsync(OrgContext org, IReadOnlyList<Guid> userIds, CancellationToken ct = default);
}

public sealed class MemberResourceService(
    IMemberResourceRepository repository,
    IdentityCacheEvictor identityCacheEvictor,
    ILogger<MemberResourceService> logger) : IMemberResourceService
{
    public async Task EnableAndBackfillAsync(OrgContext org, Guid resourceTypeId, CancellationToken ct = default)
    {
        await repository.EnableAndBackfillAsync(org, resourceTypeId, ct);
        logger.LogInformation("Resource type {ResourceTypeId} lists the members of {OrgId}", resourceTypeId, org.OrgId);
    }

    public Task DisableAsync(OrgContext org, Guid resourceTypeId, CancellationToken ct = default) =>
        repository.DisableAsync(org, resourceTypeId, ct);

    public Task<Dictionary<Guid, MemberResourceLink>> FindLinksAsync(OrgContext org, IReadOnlyList<Guid> userIds, CancellationToken ct = default) =>
        repository.FindLinksAsync(org, userIds, ct);

    public async Task UnlinkAsync(Guid tenantId, Guid userId, CancellationToken ct = default)
    {
        // Best-effort, like the stub and the member sync: the removal of the membership is the
        // operation, the resource is its shadow. A tenant whose database is not reachable (still
        // provisioning, being deleted) must not turn a removal into a 500.
        try
        {
            await repository.UnlinkAsync(tenantId, userId, ct);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Failed to deactivate the member resource of {UserId} in tenant {TenantId}", userId, tenantId);
        }
        identityCacheEvictor.EvictStub(userId, tenantId);
    }
}
