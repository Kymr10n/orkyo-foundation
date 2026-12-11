using Api.Constants;
using Api.Helpers;
using Api.Services;
using Npgsql;

namespace Api.Repositories;

/// <summary>
/// The writes behind <c>member_resources_enabled</c> that own their connection: the switch
/// itself (with the backfill) and a member leaving. The request path shares the statements in
/// <see cref="MemberResourceSql"/> on a connection it already holds.
/// </summary>
public interface IMemberResourceRepository
{
    /// <summary>
    /// Turns the switch on for the type and syncs every active member of the org, in one tenant
    /// transaction: a failed backfill leaves the switch off.
    /// </summary>
    /// <exception cref="ArgumentException">The type is inactive, has no directory details or can be placed on a floorplan.</exception>
    /// <exception cref="ConflictException">Another type already has the switch on.</exception>
    Task EnableAndBackfillAsync(OrgContext org, Guid resourceTypeId, CancellationToken ct = default);

    /// <summary>
    /// Turns the switch off and releases the links the automation made. The rows stay as they
    /// are; a user links to at most one resource, so a link left behind would block the member
    /// on the next type the switch moves to.
    /// </summary>
    Task DisableAsync(OrgContext org, Guid resourceTypeId, CancellationToken ct = default);

    /// <summary>
    /// Deactivates and unlinks the member's resource of the flagged type in the tenant's
    /// database. By tenant id, not <see cref="OrgContext"/>: the SaaS control plane removes
    /// members without one. Nothing happens for an unknown tenant.
    /// </summary>
    Task UnlinkAsync(Guid tenantId, Guid userId, CancellationToken ct = default);

    /// <summary>
    /// The linked resource of each listed member that has one, in the org's database. For the
    /// Users page, which lists members from the control plane.
    /// </summary>
    Task<Dictionary<Guid, MemberResourceLink>> FindLinksAsync(OrgContext org, IReadOnlyList<Guid> userIds, CancellationToken ct = default);
}

/// <summary>A member's linked resource: enough to open it.</summary>
public sealed record MemberResourceLink(Guid ResourceId, string ResourceTypeKey);

public sealed class MemberResourceRepository(IDbConnectionFactory connectionFactory) : IMemberResourceRepository
{
    public async Task EnableAndBackfillAsync(OrgContext org, Guid resourceTypeId, CancellationToken ct = default)
    {
        // The member list lives in the control plane; the tenant mirror only knows who has been
        // invited or has made a request. In Community both tables are in the one database.
        var members = await ListActiveMembersAsync(org.OrgId, ct);

        await using var conn = connectionFactory.CreateOrgConnection(org);
        await conn.OpenAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(ct);

        int flipped;
        await using (var flip = new NpgsqlCommand(@"
            UPDATE resource_types SET member_resources_enabled = true
             WHERE id = @id AND is_active AND has_directory_profile AND NOT has_geometry", conn, tx))
        {
            flip.Parameters.AddWithValue("id", resourceTypeId);
            try
            {
                flipped = await flip.ExecuteNonQueryAsync(ct);
            }
            catch (PostgresException pg) when (pg.SqlState == PostgresErrorCodes.UniqueViolation)
            {
                // uq_resource_types_one_member_type: a user links to at most one resource.
                await tx.RollbackAsync(ct);
                throw new ConflictException("Another resource type already lists the members. Turn it off there first");
            }
        }

        if (flipped == 0)
        {
            await tx.RollbackAsync(ct);
            throw new ArgumentException("Only an active type with directory details that cannot be placed on a floorplan can list the members");
        }

        foreach (var (userId, email, displayName) in members)
            await MemberResourceSql.SyncMemberAsync(conn, tx, userId, email, displayName, ct);

        await tx.CommitAsync(ct);
    }

    public async Task DisableAsync(OrgContext org, Guid resourceTypeId, CancellationToken ct = default)
    {
        await using var conn = connectionFactory.CreateOrgConnection(org);
        await conn.OpenAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(ct);
        await using var cmd = new NpgsqlCommand(@"
            UPDATE resource_types SET member_resources_enabled = false WHERE id = @id;
            UPDATE resources SET linked_user_id = NULL WHERE resource_type_id = @id AND linked_user_id IS NOT NULL", conn, tx);
        cmd.Parameters.AddWithValue("id", resourceTypeId);
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task UnlinkAsync(Guid tenantId, Guid userId, CancellationToken ct = default)
    {
        string? dbIdentifier;
        await using (var cp = connectionFactory.CreateControlPlaneConnection())
        {
            dbIdentifier = await cp.QuerySingleOrDefaultAsync(
                "SELECT db_identifier FROM tenants WHERE id = @id",
                p => p.AddWithValue("id", tenantId), r => r.GetString("db_identifier"), ct);
        }
        if (dbIdentifier is null)
            return;

        // Resolved from the control plane, the UserPurgeRepository way — never an identifier a caller supplied.
        await using var tenantDb = connectionFactory.CreateConnectionForDatabase(dbIdentifier);
        await tenantDb.OpenAsync(ct);
        await MemberResourceSql.UnlinkAsync(tenantDb, null, userId, ct);
    }

    public async Task<Dictionary<Guid, MemberResourceLink>> FindLinksAsync(OrgContext org, IReadOnlyList<Guid> userIds, CancellationToken ct = default)
    {
        if (userIds.Count == 0) return [];
        await using var conn = connectionFactory.CreateOrgConnection(org);
        var rows = await conn.QueryListAsync(@"
            SELECT r.id, r.linked_user_id, rt.key
              FROM resources r
              JOIN resource_types rt ON rt.id = r.resource_type_id
             WHERE r.linked_user_id = ANY(@ids)",
            p => p.AddWithValue("ids", userIds.ToArray()),
            r => (UserId: r.GetGuid("linked_user_id"), Link: new MemberResourceLink(r.GetGuid("id"), r.GetString("key"))), ct);
        return rows.ToDictionary(x => x.UserId, x => x.Link);
    }

    private async Task<List<(Guid UserId, string Email, string? DisplayName)>> ListActiveMembersAsync(Guid tenantId, CancellationToken ct)
    {
        await using var cp = connectionFactory.CreateControlPlaneConnection();
        return await cp.QueryListAsync(@"
            SELECT u.id, u.email, u.display_name
              FROM users u
              JOIN tenant_memberships tm ON tm.user_id = u.id
             WHERE tm.tenant_id = @tenantId AND tm.status = @active",
            p =>
            {
                p.AddWithValue("tenantId", tenantId);
                p.AddWithValue("active", MembershipStatusConstants.Active);
            },
            r => (r.GetGuid("id"), r.GetString("email"), r.GetNullableString("display_name")), ct);
    }
}
