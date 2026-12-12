using Api.Models;
using Npgsql;
using NpgsqlTypes;

namespace Api.Repositories;

/// <summary>
/// The statements behind <c>resource_types.member_resources_enabled</c> (migration 2060): one
/// resource of the flagged type per workspace member, keyed by <c>resources.linked_user_id</c>.
/// Static and connection-taking like <see cref="ActiveAdminGuard"/>, because the request path
/// (<c>TenantUserService</c>), the backfill (<c>MemberResourceService</c>) and the erasure purge
/// all need the same SQL on a connection they already hold.
/// </summary>
public static class MemberResourceSql
{
    /// <summary>
    /// The one INSERT of the tenant-local user mirror (<c>users</c>, migration 1110). A given
    /// display name is stored; null leaves the stored one alone, so a stub call never erases
    /// what a member sync wrote.
    /// </summary>
    public static async Task UpsertMirrorAsync(
        NpgsqlConnection conn, NpgsqlTransaction? tx, Guid userId, string email, string? displayName, CancellationToken ct = default)
    {
        await using var cmd = new NpgsqlCommand(@"
            INSERT INTO users (id, email, display_name, created_at)
            VALUES (@id, @email, @displayName, NOW())
            ON CONFLICT (id) DO UPDATE
                SET display_name = COALESCE(EXCLUDED.display_name, users.display_name),
                    synced_at = NOW()", conn, tx);
        cmd.Parameters.AddWithValue("id", userId);
        cmd.Parameters.AddWithValue("email", email.ToLowerInvariant());
        cmd.Parameters.AddNullable("displayName", displayName);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    /// <summary>
    /// One member, fully synced: the resource renamed while it still follows the member's name,
    /// the mirror row with the current name, and the member's resource of the flagged type.
    /// The name falls back to the address — the same placeholder UserProvisioningService uses —
    /// until a sign-in brings the real one.
    /// </summary>
    public static async Task SyncMemberAsync(
        NpgsqlConnection conn, NpgsqlTransaction? tx, Guid userId, string email, string? displayName, CancellationToken ct = default)
    {
        var name = string.IsNullOrWhiteSpace(displayName) ? email.ToLowerInvariant() : displayName.Trim();
        // Rename first: the rule compares the resource with the name the mirror holds now.
        await RenameFollowingAsync(conn, tx, userId, name, ct);
        await UpsertMirrorAsync(conn, tx, userId, email, name, ct);
        await EnsureAsync(conn, tx, userId, email, name, ct);
    }

    /// <summary>
    /// Makes sure the member has exactly one resource of the flagged type. A no-op when no type
    /// has the switch on. Otherwise, in order: a resource already linked to the user is left as
    /// it is; an unlinked resource of the type with the same email (case-insensitive) is adopted
    /// and reactivated; else one resource is created with the member's name and email.
    /// </summary>
    /// <remarks>
    /// One statement, so two first requests of the same member end with one row: the second
    /// UPDATE re-checks <c>linked_user_id IS NULL</c> after the row lock and finds nothing, and
    /// its INSERT then hits <c>uq_resources_linked_user</c> and does nothing. A linked resource
    /// that an admin deactivated stays inactive — only an adoption reactivates — so a deliberate
    /// deactivation does not undo itself on the member's next request.
    /// </remarks>
    public static async Task EnsureAsync(
        NpgsqlConnection conn, NpgsqlTransaction? tx, Guid userId, string email, string name, CancellationToken ct = default)
    {
        await using var cmd = new NpgsqlCommand(@"
            WITH t AS (
                SELECT id FROM resource_types WHERE member_resources_enabled AND is_active LIMIT 1
            ), linked AS (
                SELECT r.id FROM resources r JOIN t ON t.id = r.resource_type_id
                 WHERE r.linked_user_id = @userId
            ), candidate AS (
                SELECT r.id FROM resources r JOIN t ON t.id = r.resource_type_id
                 WHERE r.linked_user_id IS NULL AND r.email = @email::citext
                   AND NOT EXISTS (SELECT 1 FROM linked)
                 ORDER BY r.is_active DESC, r.created_at, r.id
                 LIMIT 1
            ), adopted AS (
                UPDATE resources r SET linked_user_id = @userId, is_active = true
                  FROM candidate c
                 WHERE r.id = c.id AND r.linked_user_id IS NULL
                RETURNING r.id
            )
            INSERT INTO resources
                (resource_type_id, name, email, linked_user_id,
                 allocation_mode, base_availability_percent, cross_site_allowed,
                 properties, custom_fields)
            SELECT t.id, @name, @email::citext, @userId,
                   'Fractional', 100, true, '{}'::jsonb, '{}'::jsonb
              FROM t
             WHERE NOT EXISTS (SELECT 1 FROM linked) AND NOT EXISTS (SELECT 1 FROM adopted)
            ON CONFLICT (linked_user_id) WHERE linked_user_id IS NOT NULL DO NOTHING", conn, tx);
        cmd.Parameters.AddWithValue("userId", userId);
        cmd.Parameters.AddWithValue("email", NpgsqlDbType.Text, email);
        cmd.Parameters.AddWithValue("name", name);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    /// <summary>
    /// Renames the member's resource to the new display name while it still carries the name
    /// the sync last wrote (the mirror row's <c>display_name</c>). A name an admin edited by
    /// hand differs from that value and is left alone. Run before the mirror row is updated.
    /// </summary>
    public static async Task<int> RenameFollowingAsync(
        NpgsqlConnection conn, NpgsqlTransaction? tx, Guid userId, string name, CancellationToken ct = default)
    {
        await using var cmd = new NpgsqlCommand(@"
            UPDATE resources r SET name = @name
              FROM resource_types rt, users u
             WHERE rt.id = r.resource_type_id AND rt.member_resources_enabled
               AND r.linked_user_id = @userId AND u.id = @userId
               AND r.name = u.display_name AND r.name IS DISTINCT FROM @name", conn, tx);
        cmd.Parameters.AddWithValue("userId", userId);
        cmd.Parameters.AddWithValue("name", name);
        return await cmd.ExecuteNonQueryAsync(ct);
    }

    /// <summary>
    /// An erased account: every resource linked to it loses the personal data the sync wrote or
    /// the member uploaded — name, email, the encrypted notes and the photo — and is deactivated
    /// and unlinked. Assignments and history stay on the anonymous row, so past schedules keep
    /// their shape. Not scoped to the flagged type: the link is the evidence the row is this
    /// person's. Runs in the purge, from the control plane, with no OrgContext; the deleted
    /// photo's bytes are not taken off the tenant's storage counter (at most one photo per erased
    /// member, in the tenant's disfavour).
    /// </summary>
    public static async Task<int> EraseAsync(
        NpgsqlConnection conn, NpgsqlTransaction? tx, Guid userId, CancellationToken ct = default)
    {
        await using var cmd = new NpgsqlCommand(@"
            WITH target AS (
                SELECT id FROM resources WHERE linked_user_id = @userId
            ), photo AS (
                DELETE FROM assets a USING target t
                 WHERE a.owner_type = @ownerType AND a.asset_type = @assetType AND a.owner_id = t.id
            )
            UPDATE resources r
               SET name = @name, email = NULL, notes = NULL, is_active = false, linked_user_id = NULL
              FROM target t
             WHERE r.id = t.id", conn, tx);
        cmd.Parameters.AddWithValue("userId", userId);
        cmd.Parameters.AddWithValue("ownerType", AssetOwnerTypes.Resource);
        cmd.Parameters.AddWithValue("assetType", AssetTypes.Photo);
        cmd.Parameters.AddWithValue("name", ErasedMemberName);
        return await cmd.ExecuteNonQueryAsync(ct);
    }

    /// <summary>What an erased member's person is called afterwards.</summary>
    public const string ErasedMemberName = "Removed member";

    /// <summary>
    /// A member who left the workspace: their resource of the flagged type is deactivated and
    /// unlinked. It keeps its assignments and history, and a later rejoin adopts it by email.
    /// Scoped to the flagged type, so a link made by hand on another type is untouched.
    /// </summary>
    public static async Task<int> UnlinkAsync(
        NpgsqlConnection conn, NpgsqlTransaction? tx, Guid userId, CancellationToken ct = default)
    {
        await using var cmd = new NpgsqlCommand(@"
            UPDATE resources r SET is_active = false, linked_user_id = NULL
              FROM resource_types rt
             WHERE rt.id = r.resource_type_id AND rt.member_resources_enabled
               AND r.linked_user_id = @userId", conn, tx);
        cmd.Parameters.AddWithValue("userId", userId);
        return await cmd.ExecuteNonQueryAsync(ct);
    }
}
