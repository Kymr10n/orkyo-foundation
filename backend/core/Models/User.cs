using Api.Security;

namespace Api.Models;

/// <summary>
/// Global lifecycle state of a user account in the control plane.
/// Distinct from per-tenant membership status. Shared across SaaS and Community.
/// </summary>
public enum UserStatus
{
    Active,
    Disabled,
    PendingVerification
}

/// <summary>
/// Composite user-with-tenant-membership projection used by user listing /
/// detail endpoints. Identity fields come from <c>users</c>; <see cref="Role"/>
/// and <see cref="IsTenantAdmin"/> come from the joined <c>tenant_memberships</c>
/// row for the active tenant.
/// </summary>
public class User
{
    public Guid Id { get; set; }
    public required string Email { get; set; }
    public required string DisplayName { get; set; }
    public UserStatus Status { get; set; }
    /// <summary>
    /// Per-tenant role from <c>tenant_memberships.role</c>. The string form is
    /// <c>RoleConstants</c>; <c>RoleConstants.ParseRoleString</c>/<c>ToDbValue</c> convert.
    /// </summary>
    public TenantRole Role { get; set; }
    public bool IsTenantAdmin { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public DateTime? LastLoginAt { get; set; }
    public string? KeycloakId { get; set; }
    public string? KeycloakMetadata { get; set; } // JSON
}
