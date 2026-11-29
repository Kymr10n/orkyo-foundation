using Api.Security;

namespace Api.Constants;

/// <summary>
/// Tenant role string constants for database storage and API communication.
/// These map to the <see cref="TenantRole"/> enum values.
/// </summary>
public static class RoleConstants
{
    public const string Admin = "admin";
    public const string Editor = "editor";
    public const string Viewer = "viewer";
    public const string None = "none";

    /// <summary>
    /// Parses a role string (case-insensitive) into a <see cref="TenantRole"/>.
    /// Unknown or null values map to <see cref="TenantRole.None"/>.
    /// </summary>
    public static TenantRole ParseRoleString(string? roleString)
    {
        return roleString?.ToLowerInvariant() switch
        {
            Admin => TenantRole.Admin,
            Editor => TenantRole.Editor,
            Viewer => TenantRole.Viewer,
            _ => TenantRole.None,
        };
    }

    /// <summary>
    /// The string stored in <c>tenant_memberships.role</c> / <c>invitations.role</c> and sent on
    /// the wire for a <see cref="TenantRole"/>. An explicit switch, not the enum member name, so
    /// renaming a member can never change what a row holds. <see cref="TenantRole.None"/> is
    /// "not a member" and is never written.
    /// </summary>
    public static string ToDbValue(TenantRole role) => role switch
    {
        TenantRole.Admin => Admin,
        TenantRole.Editor => Editor,
        TenantRole.Viewer => Viewer,
        _ => throw new ArgumentOutOfRangeException(nameof(role), role, "Only a member role has a stored value"),
    };

    /// <summary>
    /// Returns true if the supplied string matches one of the known role strings
    /// (admin / editor / viewer). Comparison is case-insensitive.
    /// </summary>
    public static bool IsValidRole(string? role)
    {
        if (string.IsNullOrEmpty(role)) return false;
        var lower = role.ToLowerInvariant();
        return lower == Admin || lower == Editor || lower == Viewer;
    }
}
