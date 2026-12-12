using Api.Repositories;
using Api.Services;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;

namespace Orkyo.Foundation.Tests.Integration;

/// <summary>
/// The member sync against a real tenant schema: <see cref="TenantUserService.EnsureMemberAsync"/>
/// on top of <see cref="MemberResourceSql"/>. The fixture's person type carries the switch for
/// the duration of each test and gives it back in <c>finally</c>, because the database is shared
/// and a second flagged type is refused.
/// </summary>
[Trait(TestCategories.Name, TestCategories.Database)]
[Collection(PostgresCollection.Name)]
public sealed class MemberResourceSyncIntegrationTests
{
    private readonly PostgresFixture _fixture;

    public MemberResourceSyncIntegrationTests(PostgresFixture fixture)
    {
        _fixture = fixture;
    }

    [Fact]
    public async Task EnsureMember_WithoutAFlaggedType_WritesTheMirrorRowOnly()
    {
        var service = BuildService();
        var userId = Guid.NewGuid();

        (await service.EnsureMemberAsync(Org(), userId, $"Nobody-{userId:N}@Example.com", "No Body")).Should().BeTrue();

        (await ReadMirrorAsync(userId)).Should().Be(($"nobody-{userId:N}@example.com", "No Body"));
        (await ReadLinkedResourcesAsync(userId)).Should().BeEmpty();
    }

    [Fact]
    public async Task EnsureMember_CreatesOneResource_AndIsIdempotent()
    {
        await WithPersonFlaggedAsync(async () =>
        {
            var service = BuildService();
            var userId = Guid.NewGuid();
            var email = $"member-{userId:N}@example.com";

            await service.EnsureMemberAsync(Org(), userId, email, "Ada Member");
            // Two first requests of the same member race here; the statement is the guard.
            await Task.WhenAll(
                service.EnsureMemberAsync(Org(), userId, email, "Ada Member"),
                service.EnsureMemberAsync(Org(), userId, email, "Ada Member"));

            var rows = await ReadLinkedResourcesAsync(userId);
            var row = rows.Should().ContainSingle().Subject;
            row.Name.Should().Be("Ada Member");
            row.Email.Should().Be(email);
            row.IsActive.Should().BeTrue();
            row.AllocationMode.Should().Be("Fractional");
        });
    }

    [Fact]
    public async Task EnsureMember_AdoptsTheSameEmailResource_CaseInsensitive_AndReactivatesIt()
    {
        await WithPersonFlaggedAsync(async () =>
        {
            var service = BuildService();
            var userId = Guid.NewGuid();
            var existing = await InsertPersonAsync("Grace Existing", $"Grace.{userId:N}@Example.com", isActive: false);

            await service.EnsureMemberAsync(Org(), userId, $"grace.{userId:N}@example.com", "Grace Member");

            var row = (await ReadLinkedResourcesAsync(userId)).Should().ContainSingle().Subject;
            row.Id.Should().Be(existing, "the same address is the same person, not a second row");
            row.IsActive.Should().BeTrue();
            row.Name.Should().Be("Grace Existing", "an adopted resource keeps the name it had");
        });
    }

    [Fact]
    public async Task EnsureMember_RenamesWhileTheResourceFollowsTheMember_NotAfterAHandEdit()
    {
        await WithPersonFlaggedAsync(async () =>
        {
            var service = BuildService();
            var userId = Guid.NewGuid();
            var email = $"renamed-{userId:N}@example.com";

            // Invited without a name: the address is the placeholder.
            await service.EnsureMemberAsync(Org(), userId, email, displayName: null);
            (await ReadLinkedResourcesAsync(userId)).Single().Name.Should().Be(email);

            // First sign-in brings the name.
            await service.EnsureMemberAsync(Org(), userId, email, "Linus Member");
            (await ReadLinkedResourcesAsync(userId)).Single().Name.Should().Be("Linus Member");

            // An admin renames the resource; a later profile change must not undo that.
            await ExecuteAsync("UPDATE resources SET name = 'L. Member (Shift B)' WHERE linked_user_id = @id", userId);
            await service.EnsureMemberAsync(Org(), userId, email, "Linus T. Member");
            (await ReadLinkedResourcesAsync(userId)).Single().Name.Should().Be("L. Member (Shift B)");
            (await ReadMirrorAsync(userId))!.Value.DisplayName.Should().Be("Linus T. Member", "the mirror still follows");
        });
    }

    [Fact]
    public async Task Unlink_DeactivatesAndUnlinks_AndTheNextSyncAdoptsItBack()
    {
        await WithPersonFlaggedAsync(async () =>
        {
            var service = BuildService();
            var userId = Guid.NewGuid();
            var email = $"left-{userId:N}@example.com";
            await service.EnsureMemberAsync(Org(), userId, email, "Lea Member");
            var resourceId = (await ReadLinkedResourcesAsync(userId)).Single().Id;

            await using (var conn = await _fixture.OpenTestTenantConnectionAsync())
                (await MemberResourceSql.UnlinkAsync(conn, null, userId)).Should().Be(1);

            (await ReadLinkedResourcesAsync(userId)).Should().BeEmpty();
            (await ReadResourceAsync(resourceId)).IsActive.Should().BeFalse();

            // Rejoin: the same address is adopted and reactivated, no second row.
            await service.EnsureMemberAsync(Org(), userId, email, "Lea Member");
            var row = (await ReadLinkedResourcesAsync(userId)).Should().ContainSingle().Subject;
            row.Id.Should().Be(resourceId);
            row.IsActive.Should().BeTrue();
        });
    }

    [Fact]
    public async Task CreateUserStub_KeepsTheDisplayNameAMemberSyncWrote()
    {
        var service = BuildService();
        var userId = Guid.NewGuid();
        var email = $"stub-{userId:N}@example.com";

        await service.EnsureMemberAsync(Org(), userId, email, "Named Member");
        await service.CreateUserStubInTenantDatabaseAsync(Org(), userId, email);

        (await ReadMirrorAsync(userId))!.Value.DisplayName.Should().Be("Named Member");
    }

    [Fact]
    public async Task EnsureMember_ReturnsFalse_WhenTheTenantDatabaseIsUnreachable()
    {
        // Best-effort on the request path: a sync that cannot run must not break sign-in, and
        // must say so, so the pipeline does not cache "done".
        var service = BuildService();
        var unreachable = new OrgContext
        {
            OrgId = Guid.NewGuid(),
            OrgSlug = "unreachable",
            DbConnectionString = "Host=127.0.0.1;Port=1;Database=none;Username=none;Password=none;Timeout=1",
            Status = "active",
        };

        (await service.EnsureMemberAsync(unreachable, Guid.NewGuid(), "x@example.com", "X")).Should().BeFalse();
    }

    [Fact]
    public async Task FindLinks_WithNoMembers_ReturnsEmptyWithoutAQuery()
    {
        var repository = new MemberResourceRepository(_fixture.CreateConnectionFactory());

        (await repository.FindLinksAsync(Org(), [])).Should().BeEmpty();
    }

    // ── composition ──────────────────────────────────────────────────────────

    private TenantUserService BuildService() =>
        new(_fixture.CreateConnectionFactory(), NullLogger<TenantUserService>.Instance);

    private OrgContext Org() => new()
    {
        OrgId = Guid.NewGuid(),
        OrgSlug = "test-tenant",
        DbConnectionString = _fixture.TestTenantConnectionString,
        Status = "active",
    };

    private async Task WithPersonFlaggedAsync(Func<Task> body)
    {
        await ExecuteAsync("UPDATE resource_types SET member_resources_enabled = true WHERE key = 'person'");
        try { await body(); }
        finally { await ExecuteAsync("UPDATE resource_types SET member_resources_enabled = false WHERE key = 'person'"); }
    }

    // ── direct DB access (bypasses the service under test) ───────────────────

    private sealed record ResourceRow(Guid Id, string Name, string? Email, bool IsActive, string AllocationMode);

    private async Task ExecuteAsync(string sql, Guid? id = null)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        if (id is { } value) cmd.Parameters.AddWithValue("id", value);
        await cmd.ExecuteNonQueryAsync();
    }

    private async Task<Guid> InsertPersonAsync(string name, string email, bool isActive)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand(@"
            INSERT INTO resources (resource_type_id, name, email, allocation_mode, is_active, properties, custom_fields)
            SELECT id, @name, @email::citext, 'Fractional', @isActive, '{}'::jsonb, '{}'::jsonb
              FROM resource_types WHERE key = 'person'
            RETURNING id", conn);
        cmd.Parameters.AddWithValue("name", name);
        cmd.Parameters.AddWithValue("email", email);
        cmd.Parameters.AddWithValue("isActive", isActive);
        return (Guid)(await cmd.ExecuteScalarAsync())!;
    }

    private async Task<(string Email, string? DisplayName)?> ReadMirrorAsync(Guid userId)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand("SELECT email, display_name FROM users WHERE id = @id", conn);
        cmd.Parameters.AddWithValue("id", userId);
        await using var reader = await cmd.ExecuteReaderAsync();
        if (!await reader.ReadAsync()) return null;
        return (reader.GetString(0), reader.IsDBNull(1) ? null : reader.GetString(1));
    }

    private async Task<List<ResourceRow>> ReadLinkedResourcesAsync(Guid userId)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand(
            "SELECT id, name, email::text, is_active, allocation_mode FROM resources WHERE linked_user_id = @id", conn);
        cmd.Parameters.AddWithValue("id", userId);
        return await ReadRowsAsync(cmd);
    }

    private async Task<ResourceRow> ReadResourceAsync(Guid id)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand(
            "SELECT id, name, email::text, is_active, allocation_mode FROM resources WHERE id = @id", conn);
        cmd.Parameters.AddWithValue("id", id);
        return (await ReadRowsAsync(cmd)).Single();
    }

    private static async Task<List<ResourceRow>> ReadRowsAsync(NpgsqlCommand cmd)
    {
        var rows = new List<ResourceRow>();
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
            rows.Add(new ResourceRow(reader.GetGuid(0), reader.GetString(1), reader.IsDBNull(2) ? null : reader.GetString(2), reader.GetBoolean(3), reader.GetString(4)));
        return rows;
    }
}
