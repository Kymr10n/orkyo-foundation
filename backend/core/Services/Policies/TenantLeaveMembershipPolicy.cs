namespace Api.Services;

public enum TenantLeaveMembershipDecision
{
    Allowed,
    OwnerCannotLeave,
    NotMember
}

/// <summary>
/// The pure part of "may this user leave this tenant". The last-active-admin rule is not here on
/// purpose: <c>ActiveAdminGuard</c> enforces it inside the membership delete itself
/// (<c>ITenantControlPlaneRepository.DeleteMembershipAsync</c>), where a concurrent demotion
/// cannot slip past it, and reports a refusal as a <c>ConflictException</c>.
/// </summary>
public static class TenantLeaveMembershipPolicy
{
    public static TenantLeaveMembershipDecision Evaluate(Guid? ownerUserId, Guid actorUserId, string? actorRole)
    {
        if (ownerUserId == actorUserId)
            return TenantLeaveMembershipDecision.OwnerCannotLeave;

        if (actorRole == null)
            return TenantLeaveMembershipDecision.NotMember;

        return TenantLeaveMembershipDecision.Allowed;
    }
}
