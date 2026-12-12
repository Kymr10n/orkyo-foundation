using Api.Repositories;
using Api.Services;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;

namespace Orkyo.Foundation.Tests.Integration;

/// <summary>
/// The tenant half of an erasure, against a real tenant schema: the member's person is
/// anonymised and its photo deleted before the mirror row goes. Flags the fixture's person type
/// for the duration of the test and gives it back in <c>finally</c>, like
/// <see cref="MemberResourceSyncIntegrationTests"/>.
/// </summary>
[Trait(TestCategories.Name, TestCategories.Database)]
[Collection(PostgresCollection.Name)]
public sealed class UserPurgeRepositoryIntegrationTests
{
    private readonly PostgresFixture _fixture;

    public UserPurgeRepositoryIntegrationTests(PostgresFixture fixture)
    {
        _fixture = fixture;
    }

    [Fact]
    public async Task PurgeTenantDatabase_AnonymisesTheMembersPerson_AndDeletesItsPhoto()
    {
        await ExecuteAsync("UPDATE resource_types SET member_resources_enabled = true WHERE key = 'person'");
        try
        {
            var factory = _fixture.CreateConnectionFactory();
            var userId = Guid.NewGuid();
            var email = $"erased-{userId:N}@example.com";
            await new TenantUserService(factory, NullLogger<TenantUserService>.Instance)
                .EnsureMemberAsync(Org(), userId, email, "Erased Member");
            var resourceId = await ScalarGuidAsync("SELECT id FROM resources WHERE linked_user_id = @id", userId);
            await ExecuteAsync("UPDATE resources SET notes = 'confidential' WHERE id = @id", resourceId);
            await InsertPhotoAsync(resourceId);

            await new UserPurgeRepository(factory).PurgeTenantDatabaseAsync(PostgresFixture.TestTenantDatabase, userId);

            await using var conn = await _fixture.OpenTestTenantConnectionAsync();
            await using var cmd = new NpgsqlCommand(@"
                SELECT r.name, r.email::text, r.notes, r.is_active, r.linked_user_id,
                       (SELECT COUNT(*) FROM assets a WHERE a.owner_id = r.id) AS photos,
                       (SELECT COUNT(*) FROM users u WHERE u.id = @userId) AS mirror_rows
                  FROM resources r WHERE r.id = @id", conn);
            cmd.Parameters.AddWithValue("id", resourceId);
            cmd.Parameters.AddWithValue("userId", userId);
            await using var reader = await cmd.ExecuteReaderAsync();
            (await reader.ReadAsync()).Should().BeTrue("the row stays for the schedule's history");
            reader.GetString(reader.GetOrdinal("name")).Should().Be(MemberResourceSql.ErasedMemberName);
            reader.IsDBNull(reader.GetOrdinal("email")).Should().BeTrue();
            reader.IsDBNull(reader.GetOrdinal("notes")).Should().BeTrue();
            reader.GetBoolean(reader.GetOrdinal("is_active")).Should().BeFalse();
            reader.IsDBNull(reader.GetOrdinal("linked_user_id")).Should().BeTrue();
            reader.GetInt64(reader.GetOrdinal("photos")).Should().Be(0);
            reader.GetInt64(reader.GetOrdinal("mirror_rows")).Should().Be(0);
        }
        finally
        {
            await ExecuteAsync("UPDATE resource_types SET member_resources_enabled = false WHERE key = 'person'");
        }
    }

    private OrgContext Org() => new()
    {
        OrgId = Guid.NewGuid(),
        OrgSlug = "test-tenant",
        DbConnectionString = _fixture.TestTenantConnectionString,
        Status = "active",
    };

    private async Task ExecuteAsync(string sql, Guid? id = null)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        if (id is { } value) cmd.Parameters.AddWithValue("id", value);
        await cmd.ExecuteNonQueryAsync();
    }

    private async Task<Guid> ScalarGuidAsync(string sql, Guid id)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("id", id);
        return (Guid)(await cmd.ExecuteScalarAsync())!;
    }

    /// <summary>A photo row as the asset store writes it, minus the encryption the test does not need.</summary>
    private async Task InsertPhotoAsync(Guid resourceId)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand(@"
            INSERT INTO assets (tenant_id, owner_type, owner_id, asset_type, file_name, content_type,
                                size_bytes, checksum_sha256, storage_kind, data)
            VALUES (@tenantId, 'resource', @ownerId, 'photo', 'face.png', 'image/png',
                    3, repeat('a', 64), 'postgres', @data)", conn);
        cmd.Parameters.AddWithValue("tenantId", Guid.NewGuid());
        cmd.Parameters.AddWithValue("ownerId", resourceId);
        cmd.Parameters.AddWithValue("data", new byte[] { 1, 2, 3 });
        await cmd.ExecuteNonQueryAsync();
    }
}
