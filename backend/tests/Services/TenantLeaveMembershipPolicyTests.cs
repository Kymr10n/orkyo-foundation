using Api.Constants;
using Api.Services;

namespace Orkyo.Foundation.Tests.Services;

public class TenantLeaveMembershipPolicyTests
{
    [Fact]
    public void Evaluate_ShouldReturnOwnerCannotLeave_WhenActorOwnsTenant()
    {
        var ownerId = Guid.NewGuid();

        var decision = TenantLeaveMembershipPolicy.Evaluate(ownerId, ownerId, RoleConstants.Admin);

        decision.Should().Be(TenantLeaveMembershipDecision.OwnerCannotLeave);
    }

    [Fact]
    public void Evaluate_ShouldReturnNotMember_WhenRoleIsMissing()
    {
        var decision = TenantLeaveMembershipPolicy.Evaluate(Guid.NewGuid(), Guid.NewGuid(), actorRole: null);

        decision.Should().Be(TenantLeaveMembershipDecision.NotMember);
    }

    [Theory]
    [InlineData(RoleConstants.Admin)]
    [InlineData(RoleConstants.Editor)]
    [InlineData(RoleConstants.Viewer)]
    public void Evaluate_ShouldReturnAllowed_ForAnyNonOwnerMember(string role)
    {
        // The last-active-admin refusal is the membership delete's own guard, not a policy input.
        var decision = TenantLeaveMembershipPolicy.Evaluate(Guid.NewGuid(), Guid.NewGuid(), role);

        decision.Should().Be(TenantLeaveMembershipDecision.Allowed);
    }
}
