using Api.Constants;
using Api.Integrations.Keycloak;
using Api.Models;
using Api.Security;
using Api.Security.Quotas;
using Api.Services;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using Orkyo.Shared;

namespace Orkyo.Foundation.Tests.Services;

/// <summary>
/// DB-backed tests for <see cref="InvitationService.ResendInvitationAsync"/>,
/// <see cref="InvitationService.InviteAsync"/> and <see cref="InvitationService.AcceptInvitationAsync"/>.
///
/// <para>These are service-level, not endpoint-level, on purpose:
/// <see cref="FoundationWebApplicationFactory"/> registers
/// <c>Mock.Of&lt;IInvitationService&gt;()</c>, so an HTTP test can only ever observe the mock's
/// default <c>false</c> — it can prove the route exists and is auth-gated, and nothing more. All
/// the behaviour worth guarding (token rotation, expiry reset, the accepted guard, tenant
/// scoping) lives in the SQL, so it is exercised against a real database here.</para>
/// </summary>
[Trait(TestCategories.Name, TestCategories.Database)]
[Collection("Database collection")]
public sealed class InvitationResendServiceTests
{
    private readonly string _connString;

    private static readonly Guid TestTenantId = new("00000000-0000-0000-0000-000000000001");
    private static readonly Guid TestUserId = new("11111111-1111-1111-1111-111111111111");

    public InvitationResendServiceTests(DatabaseFixture fixture)
    {
        _connString = fixture.ControlPlaneConnectionString;
    }

    private (InvitationService Service, Mock<IEmailService> Email, Mock<ITenantUserService> TenantUsers) BuildService(
        IDbConnectionFactory? connectionFactory = null, IUserProvisioningService? userProvisioning = null)
    {
        var settings = new Mock<ITenantSettingsService>();
        settings.Setup(s => s.GetSettingsAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(new TenantSettings());

        var email = new Mock<IEmailService>();
        var tenantUsers = new Mock<ITenantUserService>();

        var service = new InvitationService(
            connectionFactory ?? new SingleTenantDbConnectionFactory(_connString),
            email.Object,
            tenantUsers.Object,
            userProvisioning ?? Mock.Of<IUserProvisioningService>(),
            settings.Object,
            Mock.Of<IQuotaEnforcer>(),
            NullLogger<InvitationService>.Instance,
            TimeProvider.System);

        return (service, email, tenantUsers);
    }

    private static TenantContext Tenant(Guid? tenantId = null) => new()
    {
        TenantId = tenantId ?? TestTenantId,
        TenantSlug = "test",
        TenantDbConnectionString = "Host=localhost;Database=unused",
        Status = "active",
    };

    [Fact]
    public async Task Resend_PendingInvitation_RotatesToken_ResetsExpiry_AndEmailsANewLink()
    {
        var (id, originalHash, originalExpiry) = await SeedInvitationAsync(expiresInDays: 1);
        var (service, email, tenantUsers) = BuildService();

        var result = await service.ResendInvitationAsync(Tenant(), id, TestUserId);

        Assert.True(result);

        var (hash, expiry, _) = await ReadAsync(id);
        Assert.NotEqual(originalHash, hash);
        Assert.True(expiry > originalExpiry,
            $"expiry must be pushed forward: was {originalExpiry:o}, now {expiry:o}");

        // The mailed token must be the NEW one — only its hash is stored, so re-sending the
        // original is impossible by construction, and a leaked old link stops working.
        email.Verify(e => e.SendInvitationEmailAsync(
            It.IsAny<string>(), It.IsAny<string>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()),
            Times.Once);
        tenantUsers.Verify(t => t.RecordAuditEventAsync(
            It.IsAny<OrgContext>(), TenantAuditActions.InvitationResent, TestUserId,
            "invitation", id.ToString(), It.IsAny<object>(), It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task Resend_UnknownInvitation_ReturnsFalse_AndSendsNothing()
    {
        var (service, email, _) = BuildService();

        var result = await service.ResendInvitationAsync(Tenant(), Guid.NewGuid(), TestUserId);

        Assert.False(result);
        email.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task Resend_AcceptedInvitation_ReturnsFalse_AndLeavesTheTokenSpent()
    {
        // An accepted invitation is spent. Resending must not mint a fresh usable token for it.
        var (id, originalHash, _) = await SeedInvitationAsync(accepted: true);
        var (service, email, _) = BuildService();

        var result = await service.ResendInvitationAsync(Tenant(), id, TestUserId);

        Assert.False(result);
        var (hash, _, _) = await ReadAsync(id);
        Assert.Equal(originalHash, hash);
        email.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task Resend_InvitationOfAnotherTenant_ReturnsFalse_AndLeavesItUntouched()
    {
        // Cross-tenant isolation: the id is guessable, so tenant scoping in the WHERE is the
        // only thing standing between an admin of tenant A and a live invite link for tenant B.
        var (id, originalHash, _) = await SeedInvitationAsync();
        var (service, email, _) = BuildService();

        var result = await service.ResendInvitationAsync(Tenant(tenantId: Guid.NewGuid()), id, TestUserId);

        Assert.False(result);
        var (hash, _, _) = await ReadAsync(id);
        Assert.Equal(originalHash, hash);
        email.VerifyNoOtherCalls();
    }

    // ── InviteAsync ──────────────────────────────────────────────────────────

    [Fact]
    public async Task Invite_ExistingAccount_AddsMembershipDirectly_ThenReportsAlreadyMember()
    {
        var (userId, email) = await SeedUserAsync();
        var (service, mail, tenantUsers) = BuildService();

        var first = await service.InviteAsync(Tenant(), TestUserId, email, TenantRole.Editor);
        var second = await service.InviteAsync(Tenant(), TestUserId, email, TenantRole.Viewer);

        // "Added" is a success and "already a member" is not: the two must be distinguishable.
        first.Should().Be(new InviteUserResult.AddedDirectly(userId, email, TenantRole.Editor));
        second.Should().BeOfType<InviteUserResult.AlreadyMember>();
        (await ReadMembershipRoleAsync(userId)).Should().Be("editor", "the second invite changes nothing");
        tenantUsers.Verify(t => t.CreateUserStubInTenantDatabaseAsync(
            It.IsAny<OrgContext>(), userId, email, It.IsAny<CancellationToken>()), Times.Once);
        mail.Verify(e => e.SendInvitationEmailAsync(
            It.IsAny<string>(), It.IsAny<string>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Invite_MatchesAnExistingAccountRegardlessOfCase()
    {
        // "Bob@x.com" and "bob@x.com" are one mailbox, so one user: inviting the other spelling
        // must add that user, not mail an invitation that would provision a second account.
        var (userId, email) = await SeedUserAsync();
        var (service, mail, _) = BuildService();

        var result = await service.InviteAsync(Tenant(), TestUserId, "  " + email.ToUpperInvariant(), TenantRole.Viewer);

        result.Should().Be(new InviteUserResult.AddedDirectly(userId, email, TenantRole.Viewer));
        mail.Verify(e => e.SendInvitationEmailAsync(
            It.IsAny<string>(), It.IsAny<string>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Invite_NewEmail_RecordsAndMailsAnInvitation()
    {
        var (service, mail, _) = BuildService();

        var result = await service.InviteAsync(Tenant(), TestUserId, $"invitee-{Guid.NewGuid():N}@example.com", TenantRole.Viewer);

        result.Should().BeOfType<InviteUserResult.Invited>();
        mail.Verify(e => e.SendInvitationEmailAsync(
            It.IsAny<string>(), ((InviteUserResult.Invited)result).Token, It.IsAny<DateTime>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    // ── AcceptInvitationAsync ────────────────────────────────────────────────

    [Fact]
    public async Task Accept_TwoConcurrentAcceptsOfOneInvitation_ExactlyOneSucceeds()
    {
        var (userId, _) = await SeedUserAsync();
        var token = SecureTokens.Generate();
        await SeedInvitationAsync(tokenHash: SecureTokens.Sha256Base64(token));

        // Both requests must finish reading the invitation before either writes. The service
        // resolves the tenant connection between the read and the write, so both wait there.
        using var bothRead = new Barrier(2);
        var factory = new BarrierConnectionFactory(new SingleTenantDbConnectionFactory(_connString), bothRead);
        var (service, _, tenantUsers) = BuildService(factory, ProvisioningReturning(userId));

        var results = await Task.WhenAll(
            Task.Run(() => service.AcceptInvitationAsync(token, "Invitee", "Secret-Passw0rd!")),
            Task.Run(() => service.AcceptInvitationAsync(token, "Invitee", "Secret-Passw0rd!")));

        results.Count(r => r.error == null).Should().Be(1, "an invitation can be used once");
        results.Single(r => r.error != null).error.Should().Be("Invitation has already been accepted");
        (await CountMembershipsAsync(userId)).Should().Be(1);
        tenantUsers.Verify(t => t.CreateUserStubInTenantDatabaseAsync(
            It.IsAny<OrgContext>(), userId, It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Accept_AlreadyAcceptedInvitation_ReturnsAlreadyAccepted_AndAddsNoMembership()
    {
        var (userId, _) = await SeedUserAsync();
        var token = SecureTokens.Generate();
        await SeedInvitationAsync(accepted: true, tokenHash: SecureTokens.Sha256Base64(token));
        var (service, _, _) = BuildService(userProvisioning: ProvisioningReturning(userId));

        var (user, error) = await service.AcceptInvitationAsync(token, "Invitee", "Secret-Passw0rd!");

        user.Should().BeNull();
        error.Should().Be("Invitation has already been accepted");
        (await CountMembershipsAsync(userId)).Should().Be(0);
    }

    private static IUserProvisioningService ProvisioningReturning(Guid userId)
    {
        var provisioning = new Mock<IUserProvisioningService>();
        provisioning.Setup(p => p.ResolveOrCreateAsync(
                It.IsAny<NpgsqlConnection>(), It.IsAny<NpgsqlTransaction?>(), It.IsAny<string>(),
                It.IsAny<string?>(), It.IsAny<string?>(), It.IsAny<bool>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UserProvisioningResult(userId, Created: false));
        return provisioning.Object;
    }

    /// <summary>Delegates every call; holds <see cref="CreateConnectionForDatabase"/> until all participants arrive.</summary>
    private sealed class BarrierConnectionFactory(IDbConnectionFactory inner, Barrier barrier) : IDbConnectionFactory
    {
        public NpgsqlConnection CreateControlPlaneConnection() => inner.CreateControlPlaneConnection();
        public NpgsqlConnection CreateTenantConnection(TenantContext tenant) => inner.CreateTenantConnection(tenant);
        public NpgsqlConnection CreateOrgConnection(OrgContext org) => inner.CreateOrgConnection(org);

        public NpgsqlConnection CreateConnectionForDatabase(string dbIdentifier)
        {
            barrier.SignalAndWait(TimeSpan.FromSeconds(10));
            return inner.CreateConnectionForDatabase(dbIdentifier);
        }
    }

    // ── seed / read helpers ───────────────────────────────────────────────────

    private async Task<(Guid Id, string Email)> SeedUserAsync()
    {
        var id = Guid.NewGuid();
        var email = $"invite-direct-{id:N}@example.com";
        await using var conn = new NpgsqlConnection(_connString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(
            "INSERT INTO users (id, email, display_name, status) VALUES (@id, @email, 'Invitee', 'active')", conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("email", email);
        await cmd.ExecuteNonQueryAsync();
        return (id, email);
    }

    private async Task<string?> ReadMembershipRoleAsync(Guid userId)
    {
        await using var conn = new NpgsqlConnection(_connString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(
            "SELECT role FROM tenant_memberships WHERE user_id = @uid AND tenant_id = @tid", conn);
        cmd.Parameters.AddWithValue("uid", userId);
        cmd.Parameters.AddWithValue("tid", TestTenantId);
        return await cmd.ExecuteScalarAsync() as string;
    }

    private async Task<int> CountMembershipsAsync(Guid userId)
    {
        await using var conn = new NpgsqlConnection(_connString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(
            "SELECT COUNT(*) FROM tenant_memberships WHERE user_id = @uid AND tenant_id = @tid", conn);
        cmd.Parameters.AddWithValue("uid", userId);
        cmd.Parameters.AddWithValue("tid", TestTenantId);
        return Convert.ToInt32(await cmd.ExecuteScalarAsync());
    }

    private async Task<(Guid Id, string TokenHash, DateTime ExpiresAt)> SeedInvitationAsync(
        bool accepted = false, int expiresInDays = 3, string? tokenHash = null)
    {
        var id = Guid.NewGuid();
        tokenHash ??= $"seed-hash-{id:N}";
        var expiresAt = DateTime.UtcNow.AddDays(expiresInDays);

        await using var conn = new NpgsqlConnection(_connString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(@"
            INSERT INTO invitations (id, email, role, invited_by, tenant_id, token_hash, expires_at, accepted_at)
            VALUES (@id, @email, 'editor', @invitedBy, @tenantId, @tokenHash, @expiresAt, @acceptedAt)", conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("email", $"resend-{id:N}@example.com");
        cmd.Parameters.AddWithValue("invitedBy", TestUserId);
        cmd.Parameters.AddWithValue("tenantId", TestTenantId);
        cmd.Parameters.AddWithValue("tokenHash", tokenHash);
        cmd.Parameters.AddWithValue("expiresAt", expiresAt);
        cmd.Parameters.AddWithValue("acceptedAt", accepted ? DateTime.UtcNow : (object)DBNull.Value);
        await cmd.ExecuteNonQueryAsync();

        return (id, tokenHash, expiresAt);
    }

    private async Task<(string TokenHash, DateTime ExpiresAt, DateTime? AcceptedAt)> ReadAsync(Guid id)
    {
        await using var conn = new NpgsqlConnection(_connString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(
            "SELECT token_hash, expires_at, accepted_at FROM invitations WHERE id = @id", conn);
        cmd.Parameters.AddWithValue("id", id);
        await using var reader = await cmd.ExecuteReaderAsync();
        Assert.True(await reader.ReadAsync(), $"invitation {id} vanished");
        return (reader.GetString(0), reader.GetDateTime(1), reader.IsDBNull(2) ? null : reader.GetDateTime(2));
    }
}
