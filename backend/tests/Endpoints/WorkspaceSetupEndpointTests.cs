using System.Net;
using System.Net.Http.Json;
using Api.Constants;
using Api.Models;

namespace Orkyo.Foundation.Tests.Endpoints;

[Trait(TestCategories.Name, TestCategories.Database)]
[Collection("Database collection")]
public class WorkspaceSetupEndpointTests(DatabaseFixture fixture)
{
    private const string Url = "/api/workspace-setup";
    private readonly HttpClient _client = fixture.CreateAuthorizedClient();

    [Fact]
    public async Task Get_IsNotRequired_WhenTheWorkspaceAlreadyHasTypes()
    {
        var status = await _client.GetFromJsonAsync<WorkspaceSetupStatus>(Url);
        Assert.False(status!.Required);
    }

    [Fact]
    public async Task Post_ActivatesTheChosenTypes()
    {
        var response = await _client.PostAsJsonAsync(Url, new { resourceTypeKeys = new[] { "test_station" } });

        response.EnsureSuccessStatusCode();
        Assert.False((await response.Content.ReadFromJsonAsync<WorkspaceSetupStatus>())!.Required);
        var types = await _client.GetFromJsonAsync<List<ResourceTypeInfo>>("/api/resource-types");
        Assert.Contains(types!, t => t.Key == "test_station" && t.IsActive);
    }

    [Fact]
    public async Task Post_RefusesAnUnknownKey()
    {
        var response = await _client.PostAsJsonAsync(Url, new { resourceTypeKeys = new[] { "spaceship" } });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Theory]
    [InlineData(RoleConstants.Viewer)]
    [InlineData(RoleConstants.Editor)]
    public async Task NonAdministrators_AreRefused(string role)
    {
        var client = fixture.CreateClientWithRole(role);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync(Url)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await client.PostAsJsonAsync(Url, new { resourceTypeKeys = Array.Empty<string>() })).StatusCode);
    }
}
