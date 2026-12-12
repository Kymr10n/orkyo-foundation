using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Api.Configuration;
using Api.Constants;
using Api.Endpoints;
using Api.Helpers;
using Api.Models;
using Api.Security;
using Api.Services;
using Api.Services.Caching;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Orkyo.Shared;

namespace Orkyo.Foundation.Tests.Endpoints;

/// <summary>
/// Tests for UserManagement endpoints.
/// Admin-only endpoints (GET /users, POST /users/invite, etc.) require Admin role.
/// Public endpoints (GET /api/invitations/validate, POST /api/invitations/accept) are anonymous.
/// Note: Full invite/accept flow is tested in InvitationEndpointsTests.
/// </summary>
[Trait(TestCategories.Name, TestCategories.Database)]
[Collection("Database collection")]
public class UserManagementEndpointsTests
{
    private readonly FoundationWebApplicationFactory _factory;
    private readonly HttpClient _client;
    private readonly HttpClient _unauthenticatedClient;
    private readonly JsonSerializerOptions _jsonOptions;
    private readonly string _connString;
    private readonly string _tenantConnString;

    public UserManagementEndpointsTests(DatabaseFixture databaseFixture)
    {
        _tenantConnString = databaseFixture.TenantConnectionString;
        // The seeded test user has admin role in DatabaseFixture
        _factory = databaseFixture.Factory;
        _client = databaseFixture.CreateAuthorizedClient();
        _unauthenticatedClient = databaseFixture.Factory.CreateClient();
        _connString = databaseFixture.ControlPlaneConnectionString + ";Include Error Detail=true";
        _jsonOptions = new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true,
            Converters = { new JsonStringEnumConverter() }
        };
    }

    private static readonly Guid TestTenantId = new("00000000-0000-0000-0000-000000000001");

    /// <summary>
    /// Insert a second active member into the test tenant with the given role and return their user ID.
    /// Avoids the "cannot delete your own account" / "cannot change your own role" guards by giving
    /// tests a distinct target user that is not the authenticated caller.
    /// </summary>
    private async Task<Guid> SeedSecondTenantMemberAsync(string role = RoleConstants.Editor)
    {
        var userId = Guid.NewGuid();

        await using var conn = new NpgsqlConnection(_connString);
        await conn.OpenAsync();

        await using var userCmd = new NpgsqlCommand(
            "INSERT INTO users (id, email, display_name, status) VALUES (@id, @email, 'Second User', @status)", conn);
        userCmd.Parameters.AddWithValue("id", userId);
        userCmd.Parameters.AddWithValue("email", $"um-second-{userId:N}@test.com");
        userCmd.Parameters.AddWithValue("status", MembershipStatusConstants.Active);
        await userCmd.ExecuteNonQueryAsync();

        await using var memberCmd = new NpgsqlCommand(@"
            INSERT INTO tenant_memberships (user_id, tenant_id, role, status, created_at, updated_at)
            VALUES (@uid, @tid, @role, @status, NOW(), NOW())
            ON CONFLICT DO NOTHING", conn);
        memberCmd.Parameters.AddWithValue("uid", userId);
        memberCmd.Parameters.AddWithValue("tid", TestTenantId);
        memberCmd.Parameters.AddWithValue("role", role);
        memberCmd.Parameters.AddWithValue("status", MembershipStatusConstants.Active);
        await memberCmd.ExecuteNonQueryAsync();

        return userId;
    }

    #region GET /api/users (Admin only)

    [Fact]
    public async Task GetAllUsers_Authenticated_Returns200()
    {
        var response = await _client.GetAsync("/api/users");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var body = await response.Content.ReadAsStringAsync();
        var doc = JsonDocument.Parse(body);
        Assert.True(doc.RootElement.TryGetProperty("users", out var users));
        Assert.Equal(JsonValueKind.Array, users.ValueKind);
    }

    [Fact]
    public async Task GetAllUsers_ReturnsUserProperties()
    {
        var response = await _client.GetAsync("/api/users");
        response.EnsureSuccessStatusCode();

        var body = await response.Content.ReadAsStringAsync();
        var doc = JsonDocument.Parse(body);
        var users = doc.RootElement.GetProperty("users");

        if (users.GetArrayLength() > 0)
        {
            var user = users[0];
            Assert.True(user.TryGetProperty("id", out _));
            Assert.True(user.TryGetProperty("email", out _));
            Assert.True(user.TryGetProperty("role", out _));
            Assert.True(user.TryGetProperty("status", out _));
            Assert.True(user.TryGetProperty("linkedResourceId", out _));
            Assert.True(user.TryGetProperty("linkedResourceTypeKey", out _));
        }
    }

    #endregion

    #region POST /api/users/invite (Admin only)

    [Fact]
    public async Task InviteUser_AlreadyMember_Returns409()
    {
        var invitations = _factory.Services.GetRequiredService<Mock<IInvitationService>>();
        invitations.Setup(i => i.InviteAsync(It.IsAny<OrgContext>(), It.IsAny<Guid>(), "member@test.com",
                It.IsAny<TenantRole>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new InviteUserResult.AlreadyMember());
        try
        {
            var response = await _client.PostAsJsonAsync(
                "/api/users/invite", new InviteUserRequest("member@test.com", TenantRole.Editor), _jsonOptions);

            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        }
        finally
        {
            invitations.Reset();
        }
    }

    [Fact]
    public async Task InviteUser_AddedDirectly_Returns200WithTheMembership()
    {
        var userId = Guid.NewGuid();
        var invitations = _factory.Services.GetRequiredService<Mock<IInvitationService>>();
        invitations.Setup(i => i.InviteAsync(It.IsAny<OrgContext>(), It.IsAny<Guid>(), "existing@test.com",
                It.IsAny<TenantRole>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new InviteUserResult.AddedDirectly(userId, "existing@test.com", TenantRole.Editor));
        try
        {
            var response = await _client.PostAsJsonAsync(
                "/api/users/invite", new InviteUserRequest("existing@test.com", TenantRole.Editor), _jsonOptions);

            // Adding an existing account is a success, not "already exists".
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var member = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("member");
            Assert.Equal(userId, member.GetProperty("userId").GetGuid());
            Assert.Equal("editor", member.GetProperty("role").GetString());
        }
        finally
        {
            invitations.Reset();
        }
    }

    #endregion

    #region GET /api/users/invitations (Admin only)

    [Fact]
    public async Task GetPendingInvitations_Authenticated_Returns200()
    {
        var response = await _client.GetAsync("/api/users/invitations");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var body = await response.Content.ReadAsStringAsync();
        var doc = JsonDocument.Parse(body);
        Assert.True(doc.RootElement.TryGetProperty("invitations", out var invitations));
        Assert.Equal(JsonValueKind.Array, invitations.ValueKind);
    }

    [Fact]
    public async Task GetPendingInvitations_ReturnsInvitationProperties()
    {
        var response = await _client.GetAsync("/api/users/invitations");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var body = await response.Content.ReadAsStringAsync();
        var doc = JsonDocument.Parse(body);
        var invitations = doc.RootElement.GetProperty("invitations");

        // If any invitations exist, verify their shape
        if (invitations.GetArrayLength() > 0)
        {
            var invite = invitations[0];
            Assert.True(invite.TryGetProperty("id", out _));
            Assert.True(invite.TryGetProperty("email", out _));
            Assert.True(invite.TryGetProperty("role", out _));
            Assert.True(invite.TryGetProperty("expiresAt", out _));
        }
    }

    #endregion

    #region DELETE /api/users/invitations/{invitationId} (Admin only)

    [Fact]
    public async Task RevokeInvitation_NonExistent_Returns404()
    {
        var response = await _client.DeleteAsync(
            $"/api/users/invitations/{Guid.NewGuid()}");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task RevokeInvitation_WhenTheServiceRevokesIt_Returns200()
    {
        var invitationId = Guid.NewGuid();
        var invitations = _factory.Services.GetRequiredService<Mock<IInvitationService>>();
        invitations.Setup(i => i.RevokeInvitationAsync(
                It.IsAny<OrgContext>(), invitationId, It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        try
        {
            var response = await _client.DeleteAsync($"/api/users/invitations/{invitationId}");

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Contains("revoked successfully", await response.Content.ReadAsStringAsync());
        }
        finally
        {
            invitations.Reset();
        }
    }

    #endregion

    #region POST /api/users/invitations/{invitationId}/resend (Admin only)

    // This route did not exist at all until 2026-07-28: the Settings → Users "Resend" button had
    // always 404'd, invisibly, because every test that touched it mocked the API module.
    //
    // Scope note: the factory's IInvitationService is a programmable Moq instance, so these tests
    // prove the route is registered, correctly auth-gated, and that the handler maps both the
    // service's answers. The behaviour itself (token rotation, expiry reset, accepted guard,
    // tenant scoping) is covered against a real database in Services/InvitationResendServiceTests.

    [Fact]
    public async Task ResendInvitation_WhenTheServiceResendsIt_Returns200()
    {
        var invitationId = Guid.NewGuid();
        var invitations = _factory.Services.GetRequiredService<Mock<IInvitationService>>();
        invitations.Setup(i => i.ResendInvitationAsync(
                It.IsAny<OrgContext>(), invitationId, It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        try
        {
            var response = await _client.PostAsync(
                $"/api/users/invitations/{invitationId}/resend", content: null);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Contains("resent successfully", await response.Content.ReadAsStringAsync());
        }
        finally
        {
            invitations.Reset();
        }
    }

    #endregion

    #region PATCH /api/users/{userId}/role (Admin only)

    #endregion

    #region DELETE /api/users/{userId} (Admin only)

    [Fact]
    public async Task DeleteUser_NonAdmin_Returns200()
    {
        // Happy path: removing a non-admin member succeeds (last-admin guard does not apply).
        // Also confirms the endpoint returns 200 (not 500) after switching from throw to Results.BadRequest.
        var editorId = await SeedSecondTenantMemberAsync(role: "editor");

        var response = await _client.DeleteAsync($"/api/users/{editorId}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task DeleteUser_WhenTargetIsLastAdmin_Returns409()
    {
        // Regression: the service correctly raises the last-admin constraint but the endpoint
        // was propagating it as an unhandled InvalidOperationException (500). It is a 409, the
        // one contract every last-admin refusal shares.
        // Setup: seed a second admin, purge all OTHER admin memberships in the tenant so the
        // seeded second admin is the sole active admin, then try to delete them → 409.
        var targetAdminId = await SeedSecondTenantMemberAsync(role: RoleConstants.Admin);
        var testUserId = TestConstants.UserId;

        await using var conn = new NpgsqlConnection(_connString);
        await conn.OpenAsync();

        // Remove ALL admin memberships except the target so it is truly the last admin.
        await using var purge = new NpgsqlCommand(
            "DELETE FROM tenant_memberships WHERE tenant_id = @tid AND role = @role AND user_id != @target", conn);
        purge.Parameters.AddWithValue("tid", TestTenantId);
        purge.Parameters.AddWithValue("role", RoleConstants.Admin);
        purge.Parameters.AddWithValue("target", targetAdminId);
        await purge.ExecuteNonQueryAsync();

        HttpResponseMessage response;
        try
        {
            response = await _client.DeleteAsync($"/api/users/{targetAdminId}");
        }
        finally
        {
            // Restore the test user as active admin.
            await using var upsert = new NpgsqlCommand(@"
                INSERT INTO tenant_memberships (user_id, tenant_id, role, status, created_at, updated_at)
                VALUES (@uid, @tid, @role, @status, NOW(), NOW())
                ON CONFLICT (user_id, tenant_id) DO UPDATE SET role = @role, status = @status", conn);
            upsert.Parameters.AddWithValue("uid", testUserId);
            upsert.Parameters.AddWithValue("tid", TestTenantId);
            upsert.Parameters.AddWithValue("role", RoleConstants.Admin);
            upsert.Parameters.AddWithValue("status", MembershipStatusConstants.Active);
            await upsert.ExecuteNonQueryAsync();
            // Clean up the seeded target's membership.
            await using var cleanup = new NpgsqlCommand(
                "DELETE FROM tenant_memberships WHERE user_id = @target AND tenant_id = @tid", conn);
            cleanup.Parameters.AddWithValue("target", targetAdminId);
            cleanup.Parameters.AddWithValue("tid", TestTenantId);
            await cleanup.ExecuteNonQueryAsync();
        }

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        Assert.Contains("last admin", body, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task UpdateUserRole_ForAMember_UpdatesTheRole()
    {
        // The success half of the same handler: the refusals were covered, the change taking
        // effect was not. Read the role back rather than trusting the message.
        var targetId = await SeedSecondTenantMemberAsync(role: RoleConstants.Viewer);

        var response = await _client.PatchAsJsonAsync(
            $"/api/users/{targetId}/role", new UpdateUserRoleRequest(TenantRole.Editor), _jsonOptions);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        await using var conn = new NpgsqlConnection(_connString);
        await conn.OpenAsync();
        await using var read = new NpgsqlCommand(
            "SELECT role FROM tenant_memberships WHERE user_id = @uid AND tenant_id = @tid", conn);
        read.Parameters.AddWithValue("uid", targetId);
        read.Parameters.AddWithValue("tid", TestTenantId);
        Assert.Equal(RoleConstants.Editor, (string?)await read.ExecuteScalarAsync());
    }

    [Fact]
    public async Task UpdateUserRole_EvictsTheCachedRole()
    {
        // The request pipeline caches each member's role for minutes; a demotion must not wait
        // for that entry to expire.
        var targetId = await SeedSecondTenantMemberAsync(role: RoleConstants.Editor);
        var cache = _factory.Services.GetRequiredService<SingleFlightCache>();
        var key = IdentityCacheKeys.Role(targetId, TestTenantId);
        cache.Set(key, TenantRole.Editor, TimeSpan.FromMinutes(5));

        var response = await _client.PatchAsJsonAsync(
            $"/api/users/{targetId}/role", new UpdateUserRoleRequest(TenantRole.Viewer), _jsonOptions);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.False(cache.TryGet<TenantRole>(key, out _));
    }

    [Fact]
    public async Task DeleteUser_EvictsTheCachedRole()
    {
        var targetId = await SeedSecondTenantMemberAsync(role: RoleConstants.Editor);
        var cache = _factory.Services.GetRequiredService<SingleFlightCache>();
        var key = IdentityCacheKeys.Role(targetId, TestTenantId);
        cache.Set(key, TenantRole.Editor, TimeSpan.FromMinutes(5));

        var response = await _client.DeleteAsync($"/api/users/{targetId}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.False(cache.TryGet<TenantRole>(key, out _));
    }

    [Fact]
    public async Task UpdateUserRole_ForAUserWhoIsNotAMember_Returns404()
    {
        // Not a validation refusal and not a last-admin refusal: the service reports no
        // such membership, and NotFoundException is what the handler turns that into.
        var request = new UpdateUserRoleRequest(TenantRole.Editor);

        var response = await _client.PatchAsJsonAsync(
            $"/api/users/{Guid.NewGuid()}/role", request, _jsonOptions);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task UpdateUserRole_WhenTargetIsLastAdmin_Returns409()
    {
        // Regression: demoting the sole active admin surfaced as 500.
        // Same isolated setup: make the seeded admin the ONLY admin, attempt demotion → 409,
        // the one contract every last-admin refusal (demote, remove, leave) shares.
        var targetAdminId = await SeedSecondTenantMemberAsync(role: RoleConstants.Admin);
        var testUserId = TestConstants.UserId;

        await using var conn = new NpgsqlConnection(_connString);
        await conn.OpenAsync();

        await using var purge = new NpgsqlCommand(
            "DELETE FROM tenant_memberships WHERE tenant_id = @tid AND role = @role AND user_id != @target", conn);
        purge.Parameters.AddWithValue("tid", TestTenantId);
        purge.Parameters.AddWithValue("role", RoleConstants.Admin);
        purge.Parameters.AddWithValue("target", targetAdminId);
        await purge.ExecuteNonQueryAsync();

        HttpResponseMessage response;
        try
        {
            var request = new UpdateUserRoleRequest(TenantRole.Editor);
            response = await _client.PatchAsJsonAsync(
                $"/api/users/{targetAdminId}/role", request, _jsonOptions);
        }
        finally
        {
            await using var upsert = new NpgsqlCommand(@"
                INSERT INTO tenant_memberships (user_id, tenant_id, role, status, created_at, updated_at)
                VALUES (@uid, @tid, @role, @status, NOW(), NOW())
                ON CONFLICT (user_id, tenant_id) DO UPDATE SET role = @role, status = @status", conn);
            upsert.Parameters.AddWithValue("uid", testUserId);
            upsert.Parameters.AddWithValue("tid", TestTenantId);
            upsert.Parameters.AddWithValue("role", RoleConstants.Admin);
            upsert.Parameters.AddWithValue("status", MembershipStatusConstants.Active);
            await upsert.ExecuteNonQueryAsync();
            await using var cleanup = new NpgsqlCommand(
                "DELETE FROM tenant_memberships WHERE user_id = @target AND tenant_id = @tid", conn);
            cleanup.Parameters.AddWithValue("target", targetAdminId);
            cleanup.Parameters.AddWithValue("tid", TestTenantId);
            await cleanup.ExecuteNonQueryAsync();
        }

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        Assert.Contains("last admin", body, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task DemoteOrRemove_WhileTheOtherAdminIsBeingDemoted_RefusesTheLastAdmin(bool remove)
    {
        // Two admins demoting each other at once must not leave the tenant without an admin.
        // An open transaction demotes every other admin; the service call runs before it
        // commits. A check-then-write sees the uncommitted demotion as still an admin and
        // proceeds; the guarded single statement waits for the lock and then refuses.
        var targetAdminId = await SeedSecondTenantMemberAsync(role: RoleConstants.Admin);
        var testUserId = TestConstants.UserId;
        var org = new OrgContext { OrgId = TestTenantId, OrgSlug = TestConstants.TenantSlug, DbConnectionString = _tenantConnString, Status = "active" };

        await using var conn = new NpgsqlConnection(_connString);
        await conn.OpenAsync();
        Exception? refusal;
        string? targetRole;
        try
        {
            await using (var demoteOthers = await RowLock.HoldAsync(_connString, @"
                UPDATE tenant_memberships SET role = @editor
                WHERE tenant_id = @tid AND role = @admin AND user_id <> @target",
                ("editor", RoleConstants.Editor), ("tid", TestTenantId), ("admin", RoleConstants.Admin), ("target", targetAdminId)))
            {
                using var scope = _factory.Services.CreateScope();
                var service = scope.ServiceProvider.GetRequiredService<IUserManagementService>();
                var call = remove
                    ? service.DeleteUserAsync(org, targetAdminId, testUserId)
                    : service.UpdateUserRoleAsync(org, targetAdminId, TenantRole.Editor, testUserId);
                await demoteOthers.WaitUntilBlockedAsync(call);
                await demoteOthers.CommitAsync();
                refusal = await Record.ExceptionAsync(() => call);
            }

            await using var read = new NpgsqlCommand(
                "SELECT role FROM tenant_memberships WHERE user_id = @uid AND tenant_id = @tid", conn);
            read.Parameters.AddWithValue("uid", targetAdminId);
            read.Parameters.AddWithValue("tid", TestTenantId);
            targetRole = (string?)await read.ExecuteScalarAsync();
        }
        finally
        {
            await using var restore = new NpgsqlCommand(
                "UPDATE tenant_memberships SET role = @admin WHERE user_id = @uid AND tenant_id = @tid", conn);
            restore.Parameters.AddWithValue("admin", RoleConstants.Admin);
            restore.Parameters.AddWithValue("uid", testUserId);
            restore.Parameters.AddWithValue("tid", TestTenantId);
            await restore.ExecuteNonQueryAsync();
            await using var cleanup = new NpgsqlCommand(
                "DELETE FROM tenant_memberships WHERE user_id = @target AND tenant_id = @tid", conn);
            cleanup.Parameters.AddWithValue("target", targetAdminId);
            cleanup.Parameters.AddWithValue("tid", TestTenantId);
            await cleanup.ExecuteNonQueryAsync();
        }

        var conflict = Assert.IsType<ConflictException>(refusal);
        Assert.Contains("last admin", conflict.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(RoleConstants.Admin, targetRole);
    }

    #endregion

    #region GET /api/invitations/validate (Public)

    [Fact]
    public async Task ValidateInvitation_MissingToken_Returns400()
    {
        var response = await _unauthenticatedClient.GetAsync("/api/invitations/validate?token=");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task ValidateInvitation_NonGuidToken_NotRejectedByEndpoint_ReachesService()
    {
        // Regression: invitation tokens are secure base64url strings, not GUIDs. The endpoint
        // must NOT reject a non-GUID token by format — it forwards to IInvitationService, which
        // owns real validity (token-hash lookup + expiry). With the default service mock the
        // call resolves as valid, so a well-formed non-GUID token returns 200, not 400.
        var response = await _unauthenticatedClient.GetAsync(
            "/api/invitations/validate?token=hUkKASuPQXdMuWgbGMWe2gUtDSKgUYzEan4Eft-JW3Y");

        Assert.NotEqual(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    #endregion

    #region POST /api/invitations/accept (Public)

    [Fact]
    public async Task AcceptInvitation_InvalidToken_Returns400()
    {
        var request = new AcceptInvitationRequest(
            Token: "invalid-token",
            DisplayName: "New User",
            Password: "SecurePassword123!");

        var response = await _unauthenticatedClient.PostAsJsonAsync(
            "/api/invitations/accept", request, _jsonOptions);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public void AcceptInvitation_IsRateLimitedPerClient()
    {
        var endpoint = _factory.Services.GetRequiredService<EndpointDataSource>().Endpoints
            .Single(e => e.Metadata.GetMetadata<IEndpointNameMetadata>()?.EndpointName == "AcceptInvitation");

        // Parenthesised: without them, a missing attribute short-circuits the whole assertion.
        (endpoint.Metadata.GetMetadata<EnableRateLimitingAttribute>()?.PolicyName)
            .Should().Be(FoundationRateLimitPolicies.BffAuth);
    }

    #endregion

    #region Self and outside-tenant guards

    private async Task<string?> RoleOfAsync(Guid userId)
    {
        await using var conn = new NpgsqlConnection(_connString);
        await conn.OpenAsync();
        await using var read = new NpgsqlCommand(
            "SELECT role FROM tenant_memberships WHERE user_id = @uid AND tenant_id = @tid", conn);
        read.Parameters.AddWithValue("uid", userId);
        read.Parameters.AddWithValue("tid", TestTenantId);
        return (string?)await read.ExecuteScalarAsync();
    }

    [Fact]
    public async Task UpdateUserRole_ForYourself_Returns400AndKeepsTheRole()
    {
        var response = await _client.PatchAsJsonAsync(
            $"/api/users/{TestConstants.UserId}/role", new UpdateUserRoleRequest(TenantRole.Viewer), _jsonOptions);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(RoleConstants.Admin, await RoleOfAsync(TestConstants.UserId));
    }

    [Fact]
    public async Task DeleteUser_Yourself_Returns400AndKeepsTheMembership()
    {
        var response = await _client.DeleteAsync($"/api/users/{TestConstants.UserId}");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(RoleConstants.Admin, await RoleOfAsync(TestConstants.UserId));
    }

    [Fact]
    public async Task DeleteUser_ForAUserWhoIsNotAMember_Returns404()
    {
        var response = await _client.DeleteAsync($"/api/users/{Guid.NewGuid()}");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    #endregion
}
