using Api.Repositories;
using Npgsql;

namespace Api.Services;

/// <summary>
/// Service for tenant-local user operations.
/// Handles user stub creation and audit logging in tenant databases.
/// </summary>
public interface ITenantUserService
{
    /// <summary>
    /// Creates a minimal user stub in the org database for FK relationships.
    /// The full user record exists in control_plane, but org databases need a stub for references.
    /// </summary>
    Task CreateUserStubInTenantDatabaseAsync(OrgContext org, Guid userId, string email, CancellationToken ct = default);

    /// <summary>
    /// A member of the org: the stub above, the member's display name on it, and — when a
    /// resource type has <c>member_resources_enabled</c> — their one resource of that type
    /// (<see cref="Repositories.MemberResourceSql"/>). Not for API tokens or break-glass site
    /// admins, who get the stub only. Best-effort like the stub; returns false when it could not
    /// run, so a caller that caches "done" can retry on the next request.
    /// </summary>
    Task<bool> EnsureMemberAsync(OrgContext org, Guid userId, string email, string? displayName, CancellationToken ct = default);

    /// <summary>
    /// Records an audit event in the org's audit log.
    /// </summary>
    Task RecordAuditEventAsync(
        OrgContext org,
        string action,
        Guid? actorUserId = null,
        string? targetType = null,
        string? targetId = null,
        object? metadata = null, CancellationToken ct = default);
}

public class TenantUserService : ITenantUserService
{
    private readonly IDbConnectionFactory _connectionFactory;
    private readonly ILogger<TenantUserService> _logger;

    public TenantUserService(
        IDbConnectionFactory connectionFactory,
        ILogger<TenantUserService> logger)
    {
        _connectionFactory = connectionFactory;
        _logger = logger;
    }

    public async Task CreateUserStubInTenantDatabaseAsync(OrgContext org, Guid userId, string email, CancellationToken ct = default)
    {
        try
        {
            await using var conn = _connectionFactory.CreateOrgConnection(org);
            await conn.OpenAsync(ct);
            await MemberResourceSql.UpsertMirrorAsync(conn, null, userId, email, displayName: null, ct);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to create user stub in tenant database for user {UserId}", userId);
        }
    }

    public async Task<bool> EnsureMemberAsync(OrgContext org, Guid userId, string email, string? displayName, CancellationToken ct = default)
    {
        try
        {
            await using var conn = _connectionFactory.CreateOrgConnection(org);
            await conn.OpenAsync(ct);
            await using var tx = await conn.BeginTransactionAsync(ct);
            await MemberResourceSql.SyncMemberAsync(conn, tx, userId, email, displayName, ct);
            await tx.CommitAsync(ct);
            return true;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to sync member {UserId} into tenant database", userId);
            return false;
        }
    }

    public async Task RecordAuditEventAsync(
        OrgContext org,
        string action,
        Guid? actorUserId = null,
        string? targetType = null,
        string? targetId = null,
        object? metadata = null, CancellationToken ct = default)
    {
        try
        {
            await using var conn = _connectionFactory.CreateOrgConnection(org);
            await conn.OpenAsync(ct);
            await AuditEventWriter.InsertTenantAsync(conn, actorUserId, action, targetType, targetId, metadata, ct);
        }
        catch (Exception ex)
        {
            // Best-effort: auditing must never fail the operation it documents (site/settings/invite
            // writes, and the platform mirror all await this directly). Log — don't propagate.
            _logger.LogError(ex, "Failed to record audit event {Action} for org {OrgId}", action, org.OrgId);
        }
    }
}
