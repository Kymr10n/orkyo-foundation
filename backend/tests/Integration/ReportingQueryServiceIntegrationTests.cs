using System.Security.Cryptography;
using Api.Constants;
using Api.Models;
using Api.Models.Reporting;
using Api.Repositories;
using Api.Security.Encryption;
using Api.Services;
using Api.Services.Reporting;
using Microsoft.Extensions.Time.Testing;
using Npgsql;

namespace Orkyo.Foundation.Tests.Integration;

/// <summary>
/// DB-backed regression tests for the reporting queries. Capacity vs demand: a resource with
/// multiple assignments must report its availability ONCE per group it belongs to — not once per
/// assignment. Throughput: in-progress and completed counts come from the effective status, since
/// the stored column never holds them.
/// </summary>
[Trait(TestCategories.Name, TestCategories.Database)]
[Collection(PostgresCollection.Name)]
public sealed class ReportingQueryServiceIntegrationTests
{
    private readonly PostgresFixture _fixture;

    public ReportingQueryServiceIntegrationTests(PostgresFixture fixture) => _fixture = fixture;

    private OrgContext Tenant() => new()
    {
        OrgId = Guid.NewGuid(),
        OrgSlug = "test-tenant",
        DbConnectionString = _fixture.TestTenantConnectionString,
        Status = "active",
    };

    [Fact]
    public async Task Throughput_CountsEffectivelyCompletedAndRunningRequests()
    {
        // A window no other test writes to. "Now" is inside the second request's schedule.
        var from = new DateTime(2098, 7, 1, 0, 0, 0, DateTimeKind.Utc);
        var to = new DateTime(2098, 8, 1, 0, 0, 0, DateTimeKind.Utc);
        var now = new DateTime(2098, 7, 20, 12, 0, 0, DateTimeKind.Utc);

        // Stored "new" (the only active value the app writes); its window has passed → done.
        var finished = await SeedRequestAsync(from.AddDays(2), from.AddDays(2).AddHours(3), "new");
        // Started inside the period and still running at "now" → in progress.
        var running = await SeedRequestAsync(now.AddHours(-1), now.AddDays(1), "new");
        // Cancelled stays cancelled whatever its schedule says.
        var cancelled = await SeedRequestAsync(from.AddDays(3), from.AddDays(3).AddHours(1), "cancelled");

        try
        {
            var svc = new ReportingQueryService(_fixture.CreateConnectionFactory(), new FakeTimeProvider(now));

            var result = await svc.GetRequestThroughputAsync(Tenant(), new ReportingQuery { From = from, To = to });

            var row = result.Items.Single();
            row.CompletedCount.Should().Be(1);
            row.InProgressCount.Should().Be(1);
            row.CancelledCount.Should().Be(1);
        }
        finally
        {
            await DeleteRequestsAsync(finished, running, cancelled);
        }
    }

    [Fact]
    public async Task Conflicts_LabelOverlappingAssignmentsAsRawOverlaps()
    {
        var factory = _fixture.CreateConnectionFactory();
        var org = new OrgContext
        {
            OrgId = Guid.NewGuid(),
            OrgSlug = "test-tenant",
            DbConnectionString = _fixture.TestTenantConnectionString,
            Status = "active",
        };
        var resources = new ResourceRepository(org, factory, TestEncryption());
        var from = new DateTime(2098, 9, 1, 0, 0, 0, DateTimeKind.Utc);
        var resource = await resources.CreateAsync(await ResourceTypeIdAsync("tool"), new CreateResourceRequest
        {
            ResourceTypeKey = "tool",
            Name = $"Tool-{Guid.NewGuid():N}",
            AllocationMode = AllocationModes.Fractional,
        });
        var req1 = await SeedRequestAsync(from.AddHours(1), from.AddHours(3));
        var req2 = await SeedRequestAsync(from.AddHours(2), from.AddHours(4));
        await SeedAssignmentAsync(req1, resource.Id, from.AddHours(1), from.AddHours(3));
        await SeedAssignmentAsync(req2, resource.Id, from.AddHours(2), from.AddHours(4));

        try
        {
            var svc = new ReportingQueryService(factory, TimeProvider.System);

            var result = await svc.GetConflictsAsync(
                Tenant(), new ReportingQuery { From = from, To = from.AddDays(1), PageSize = 5000 });

            var row = result.Items.Single(r => r.ResourceName == resource.Name);
            row.ConflictType.Should().Be(ConflictRow.RawOverlap);
            row.OverbookedHours.Should().Be(1d);
        }
        finally
        {
            await DeleteRequestsAsync(req1, req2);
            await using var conn = await _fixture.OpenTestTenantConnectionAsync();
            await using var cmd = new NpgsqlCommand("DELETE FROM resources WHERE id = @r", conn);
            cmd.Parameters.AddWithValue("r", resource.Id);
            await cmd.ExecuteNonQueryAsync();
        }
    }

    [Fact]
    public async Task CapacityVsDemand_ResourceWithMultipleAssignments_AvailabilityCountedOncePerGroup()
    {
        var factory = _fixture.CreateConnectionFactory();
        var org = new OrgContext
        {
            OrgId = Guid.NewGuid(),
            OrgSlug = "test-tenant",
            DbConnectionString = _fixture.TestTenantConnectionString,
            Status = "active",
        };
        var resources = new ResourceRepository(org, factory, TestEncryption());
        var groups = new ResourceGroupRepository(org, factory);
        var members = new ResourceGroupMemberRepository(org, factory);

        var from = new DateTime(2099, 3, 1, 0, 0, 0, DateTimeKind.Utc);
        var to = from.AddHours(10); // periodHours = 10

        // Tool resource @100% availability, in ONE unique group so the assertion is isolated from
        // any other tenant data (which lands in different (type, group) cells).
        var toolTypeId = await ResourceTypeIdAsync("tool");
        var resource = await resources.CreateAsync(toolTypeId, new CreateResourceRequest
        {
            ResourceTypeKey = "tool",
            Name = $"Tool-{Guid.NewGuid():N}",
            AllocationMode = AllocationModes.Fractional,
        });
        var group = await groups.CreateAsync("tool", $"CapGrp-{Guid.NewGuid():N}", null, 100, null, null);
        await members.SetMembersAsync(group.Id, new[] { resource.Id });

        // Two non-cancelled assignments, each tied to a 1-hour request inside the window.
        var req1 = await SeedRequestAsync(from.AddHours(1), from.AddHours(2));
        var req2 = await SeedRequestAsync(from.AddHours(3), from.AddHours(4));
        await SeedAssignmentAsync(req1, resource.Id, from.AddHours(1), from.AddHours(2));
        await SeedAssignmentAsync(req2, resource.Id, from.AddHours(3), from.AddHours(4));

        try
        {
            var svc = new ReportingQueryService(factory, TimeProvider.System);

            var result = await svc.GetCapacityVsDemandAsync(
                Tenant(), new ReportingQuery { From = from, To = to, PageSize = 5000 });

            var row = result.Items.Single(r => r.ResourceGroupName == group.Name);

            // available = 100%/100 × 10h = 10h — NOT 20h (would be 2× under the old Cartesian join).
            row.AvailableHours.Should().Be(10d);
            row.AllocatedHours.Should().Be(2d); // two 1-hour assignments
            row.DemandHours.Should().Be(2d);    // two 1-hour requests
        }
        finally
        {
            await CleanupAsync(group.Id, resource.Id, req1, req2);
        }
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    private async Task<Guid> ResourceTypeIdAsync(string key)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand("SELECT id FROM resource_types WHERE key = @key", conn);
        cmd.Parameters.AddWithValue("key", key);
        return (Guid)(await cmd.ExecuteScalarAsync())!;
    }

    private async Task<Guid> SeedRequestAsync(DateTime startTs, DateTime endTs, string status = "planned")
    {
        var id = Guid.NewGuid();
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand(@"
            INSERT INTO requests
                (id, name, site_id, status, start_ts, end_ts, minimal_duration_value, minimal_duration_unit,
                 planning_mode, created_at, updated_at)
            VALUES
                (@id, @name, NULL, @status, @startTs, @endTs, 60, 'minutes', 'leaf', @now, @now)", conn);
        cmd.Parameters.AddWithValue("id", id);
        cmd.Parameters.AddWithValue("name", $"Req {id.ToString()[..8]}");
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("startTs", startTs);
        cmd.Parameters.AddWithValue("endTs", endTs);
        cmd.Parameters.AddWithValue("now", startTs);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }

    private async Task SeedAssignmentAsync(Guid requestId, Guid resourceId, DateTime startUtc, DateTime endUtc)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand(@"
            INSERT INTO resource_assignments (id, request_id, resource_id, start_utc, end_utc, assignment_status)
            VALUES (gen_random_uuid(), @requestId, @resourceId, @start, @end, 'Planned')", conn);
        cmd.Parameters.AddWithValue("requestId", requestId);
        cmd.Parameters.AddWithValue("resourceId", resourceId);
        cmd.Parameters.AddWithValue("start", startUtc);
        cmd.Parameters.AddWithValue("end", endUtc);
        await cmd.ExecuteNonQueryAsync();
    }

    private async Task DeleteRequestsAsync(params Guid[] ids)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand(@"
            DELETE FROM resource_assignments WHERE request_id = ANY(@ids);
            DELETE FROM requests WHERE id = ANY(@ids);", conn);
        cmd.Parameters.AddWithValue("ids", ids);
        await cmd.ExecuteNonQueryAsync();
    }

    private async Task CleanupAsync(Guid groupId, Guid resourceId, Guid req1, Guid req2)
    {
        await using var conn = await _fixture.OpenTestTenantConnectionAsync();
        await using var cmd = new NpgsqlCommand(@"
            DELETE FROM resource_assignments WHERE resource_id = @r;
            DELETE FROM resource_group_members WHERE resource_id = @r;
            DELETE FROM requests WHERE id = ANY(@reqs);
            DELETE FROM resources WHERE id = @r;
            DELETE FROM resource_groups WHERE id = @g;", conn);
        cmd.Parameters.AddWithValue("r", resourceId);
        cmd.Parameters.AddWithValue("g", groupId);
        cmd.Parameters.AddWithValue("reqs", new[] { req1, req2 });
        await cmd.ExecuteNonQueryAsync();
    }

    /// <summary>
    /// A throwaway encryption service for repositories constructed directly. The key is
    /// test-local: these tests write and read within one process, so nothing has to decrypt it
    /// afterwards.
    /// </summary>
    private static IEncryptionService TestEncryption() =>
        new AesGcmEncryptionService(RandomNumberGenerator.GetBytes(32));
}
