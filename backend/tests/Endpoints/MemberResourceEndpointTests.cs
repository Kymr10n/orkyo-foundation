using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Api.Constants;
using Api.Models;
using Api.Services.Caching;
using Microsoft.Extensions.DependencyInjection;

namespace Orkyo.Foundation.Tests.Endpoints;

/// <summary>
/// The per-type switch "Members are listed here" end to end: its invariants on
/// <c>PUT /api/resource-types/{id}</c>, the backfill, the member's first request through the
/// pipeline, and a removed member's resource. Every test owns a fresh directory type and turns
/// the switch off in <c>finally</c>: the fixture database is shared and only one type per
/// workspace may have it on.
/// </summary>
[Trait(TestCategories.Name, TestCategories.Database)]
[Collection("Database collection")]
public class MemberResourceEndpointTests
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };
    private readonly HttpClient _client;
    private readonly DatabaseFixture _fixture;

    public MemberResourceEndpointTests(DatabaseFixture fixture)
    {
        _fixture = fixture;
        _client = fixture.CreateAuthorizedClient();
    }

    [Fact]
    public async Task Switch_NeedsDirectoryDetails_OnAMobileType()
    {
        var plain = await TestHelpers.CreateResourceTypeAsync(_client);
        var refused = await _client.PutAsJsonAsync($"/api/resource-types/{plain.Id}",
            new UpdateResourceTypeRequest { MemberResourcesEnabled = true });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);

        var station = await CreateDirectoryTypeAsync(hasGeometry: true);
        refused = await _client.PutAsJsonAsync($"/api/resource-types/{station.Id}",
            new UpdateResourceTypeRequest { MemberResourcesEnabled = true });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);

        var created = await _client.PostAsJsonAsync("/api/resource-types", new CreateResourceTypeRequest
        {
            Key = TestHelpers.UniqueKey("crew"),
            DisplayName = "Crew",
            DisplayNamePlural = "Crews",
            HasDirectoryProfile = false,
            MemberResourcesEnabled = true,
        });
        Assert.Equal(HttpStatusCode.BadRequest, created.StatusCode);
    }

    [Fact]
    public async Task Switch_OnePerWorkspace_AndDirectoryDetailsCannotLeaveWhileOn()
    {
        var first = await CreateDirectoryTypeAsync();
        try
        {
            var on = await SwitchAsync(first.Id, true);
            Assert.Equal(HttpStatusCode.OK, on.StatusCode);
            Assert.True((await on.Content.ReadFromJsonAsync<ResourceTypeInfo>(Json))!.MemberResourcesEnabled);

            var second = await CreateDirectoryTypeAsync();
            var refused = await SwitchAsync(second.Id, true);
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);

            // The dialog sends every flag: taking directory details away from the flagged type is a 400, not a 500.
            var invalid = await _client.PutAsJsonAsync($"/api/resource-types/{first.Id}",
                new UpdateResourceTypeRequest { HasDirectoryProfile = false, MemberResourcesEnabled = true });
            Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
            invalid = await _client.PutAsJsonAsync($"/api/resource-types/{first.Id}",
                new UpdateResourceTypeRequest { HasGeometry = true });
            Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        }
        finally
        {
            await SwitchAsync(first.Id, false);
        }
    }

    [Fact]
    public async Task SwitchOn_BackfillsEveryMember_AdoptingASameEmailResource()
    {
        var type = await CreateDirectoryTypeAsync();
        try
        {
            var email = $"jane-{Guid.NewGuid():N}@example.com";
            var janeId = await DatabaseTestUtils.CreateTestUserAsync(email, "Jane Member", TestConstants.TenantSlug, RoleConstants.Editor, active: true);
            var existing = await CreateResourceAsync(type.Key, "Jane Existing", email.ToUpperInvariant());

            Assert.Equal(HttpStatusCode.OK, (await SwitchAsync(type.Id, true)).StatusCode);

            var rows = await ListAsync(type.Key);
            var jane = Assert.Single(rows, r => r.LinkedUserId == janeId);
            Assert.Equal(existing.Id, jane.Id);
            Assert.Equal("Jane Existing", jane.Name);
            var me = Assert.Single(rows, r => r.LinkedUserId == TestConstants.UserId);
            Assert.True(me.IsActive);

            // Idempotent: switching on again, or saving the dialog with the flag still on, adds nothing.
            Assert.Equal(HttpStatusCode.OK, (await SwitchAsync(type.Id, true)).StatusCode);
            Assert.Equal(rows.Count, (await ListAsync(type.Key)).Count);
        }
        finally
        {
            await SwitchAsync(type.Id, false);
        }
    }

    [Fact]
    public async Task RemovingAMember_DeactivatesTheirResource_AndForgetsTheirSyncMark()
    {
        var type = await CreateDirectoryTypeAsync();
        try
        {
            var email = $"leaver-{Guid.NewGuid():N}@example.com";
            var userId = await DatabaseTestUtils.CreateTestUserAsync(email, "Leaver Member", TestConstants.TenantSlug, RoleConstants.Editor, active: true);
            Assert.Equal(HttpStatusCode.OK, (await SwitchAsync(type.Id, true)).StatusCode);
            var mine = Assert.Single(await ListAsync(type.Key), r => r.LinkedUserId == userId);

            // The production pipeline marks a synced member for five minutes; the removal must
            // clear that mark, or a re-added member would wait out the TTL before being re-linked.
            var cache = _fixture.Factory.Services.GetRequiredService<SingleFlightCache>();
            var mark = IdentityCacheKeys.Stub(userId, TestConstants.TenantId);
            cache.Set(mark, true, TimeSpan.FromMinutes(5));

            Assert.Equal(HttpStatusCode.OK, (await _client.DeleteAsync($"/api/users/{userId}")).StatusCode);

            var gone = await GetAsync(mine.Id);
            Assert.False(gone.IsActive);
            Assert.Null(gone.LinkedUserId);
            Assert.False(cache.TryGet<bool>(mark, out _));
        }
        finally
        {
            await SwitchAsync(type.Id, false);
        }
    }

    [Fact]
    public async Task SwitchOff_ReleasesTheLinks_SoTheSwitchCanMoveToAnotherType()
    {
        var first = await CreateDirectoryTypeAsync();
        var second = await CreateDirectoryTypeAsync();
        try
        {
            Assert.Equal(HttpStatusCode.OK, (await SwitchAsync(first.Id, true)).StatusCode);
            var mine = Assert.Single(await ListAsync(first.Key), r => r.LinkedUserId == TestConstants.UserId);

            Assert.Equal(HttpStatusCode.OK, (await SwitchAsync(first.Id, false)).StatusCode);
            var released = await GetAsync(mine.Id);
            Assert.Null(released.LinkedUserId);
            Assert.True(released.IsActive, "off stops the automation; it does not touch the rows");

            Assert.Equal(HttpStatusCode.OK, (await SwitchAsync(second.Id, true)).StatusCode);
            Assert.Single(await ListAsync(second.Key), r => r.LinkedUserId == TestConstants.UserId);
        }
        finally
        {
            await SwitchAsync(second.Id, false);
        }
    }

    [Fact]
    public async Task CreatingATypeWithTheSwitchOn_BackfillsAtOnce_AndASecondOneIs409()
    {
        var response = await _client.PostAsJsonAsync("/api/resource-types", new CreateResourceTypeRequest
        {
            Key = TestHelpers.UniqueKey("crew"),
            DisplayName = "Crew",
            DisplayNamePlural = "Crews",
            HasDirectoryProfile = true,
            MemberResourcesEnabled = true,
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var type = (await response.Content.ReadFromJsonAsync<ResourceTypeInfo>(Json))!;
        try
        {
            Assert.True(type.MemberResourcesEnabled);
            Assert.Single(await ListAsync(type.Key), r => r.LinkedUserId == TestConstants.UserId);

            var second = await _client.PostAsJsonAsync("/api/resource-types", new CreateResourceTypeRequest
            {
                Key = TestHelpers.UniqueKey("crew"),
                DisplayName = "Crew",
                DisplayNamePlural = "Crews",
                HasDirectoryProfile = true,
                MemberResourcesEnabled = true,
            });
            Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
        }
        finally
        {
            await SwitchAsync(type.Id, false);
        }
    }

    [Fact]
    public async Task Mine_Is404WithoutALink_AndTheCallersResourceAfterTheSwitch()
    {
        var type = await CreateDirectoryTypeAsync();
        try
        {
            Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync("/api/resources/mine")).StatusCode);

            Assert.Equal(HttpStatusCode.OK, (await SwitchAsync(type.Id, true)).StatusCode);

            var response = await _client.GetAsync("/api/resources/mine");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var mine = (await response.Content.ReadFromJsonAsync<ResourceInfo>(Json))!;
            Assert.Equal(TestConstants.UserId, mine.LinkedUserId);
            Assert.Equal(type.Key, mine.ResourceTypeKey);
        }
        finally
        {
            await SwitchAsync(type.Id, false);
        }
    }

    [Fact]
    public async Task UsersList_CarriesEachMembersLink_AfterTheSwitch()
    {
        var type = await CreateDirectoryTypeAsync();
        try
        {
            // Not backfilled: the backfill takes active memberships only.
            var pendingId = await DatabaseTestUtils.CreateTestUserAsync(
                $"pending-{Guid.NewGuid():N}@example.com", "Pending Member", TestConstants.TenantSlug, RoleConstants.Editor, active: false);
            Assert.Equal(HttpStatusCode.OK, (await SwitchAsync(type.Id, true)).StatusCode);
            var mine = Assert.Single(await ListAsync(type.Key), r => r.LinkedUserId == TestConstants.UserId);

            var response = await _client.GetAsync("/api/users");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var users = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("users").EnumerateArray().ToList();

            var me = Assert.Single(users, u => u.GetProperty("id").GetGuid() == TestConstants.UserId);
            Assert.Equal(mine.Id, me.GetProperty("linkedResourceId").GetGuid());
            Assert.Equal(type.Key, me.GetProperty("linkedResourceTypeKey").GetString());

            var pending = Assert.Single(users, u => u.GetProperty("id").GetGuid() == pendingId);
            Assert.Equal(JsonValueKind.Null, pending.GetProperty("linkedResourceId").ValueKind);
        }
        finally
        {
            await SwitchAsync(type.Id, false);
        }
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    private async Task<ResourceTypeInfo> CreateDirectoryTypeAsync(bool hasGeometry = false)
    {
        var response = await _client.PostAsJsonAsync("/api/resource-types", new CreateResourceTypeRequest
        {
            Key = TestHelpers.UniqueKey("crew"),
            DisplayName = "Crew",
            DisplayNamePlural = "Crews",
            HasDirectoryProfile = true,
            HasGeometry = hasGeometry,
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<ResourceTypeInfo>(Json))!;
    }

    private Task<HttpResponseMessage> SwitchAsync(Guid typeId, bool on) =>
        _client.PutAsJsonAsync($"/api/resource-types/{typeId}", new UpdateResourceTypeRequest { MemberResourcesEnabled = on });

    private async Task<ResourceInfo> CreateResourceAsync(string typeKey, string name, string email)
    {
        var response = await _client.PostAsJsonAsync("/api/resources", new CreateResourceRequest
        {
            ResourceTypeKey = typeKey,
            Name = name,
            AllocationMode = AllocationModes.Fractional,
            Email = email,
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<ResourceInfo>(Json))!;
    }

    private async Task<List<ResourceInfo>> ListAsync(string typeKey)
    {
        var response = await _client.GetAsync($"/api/resources?resourceTypeKey={typeKey}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var envelope = await response.Content.ReadFromJsonAsync<JsonElement>();
        return envelope.GetProperty("items").Deserialize<List<ResourceInfo>>(Json)!;
    }

    private async Task<ResourceInfo> GetAsync(Guid id)
    {
        var response = await _client.GetAsync($"/api/resources/{id}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<ResourceInfo>(Json))!;
    }
}
