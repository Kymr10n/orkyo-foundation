using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Api.Models;
using Api.Services;
using Api.Tests.TestHelpers;
using Npgsql;

namespace Orkyo.Foundation.Tests.Endpoints;

/// <summary>
/// The photo of one resource: upload, replace, read, delete, and how the resource read and the
/// search report it. The floorplan suite covers the shared validation; here the resource-owned
/// path is what is under test.
/// </summary>
[Trait(TestCategories.Name, TestCategories.Database)]
[Collection("Database collection")]
public class ResourcePhotoEndpointsTests
{
    private static readonly Guid TenantId = TestConstants.TenantId;

    private readonly HttpClient _client;
    private readonly string _connectionString;

    public ResourcePhotoEndpointsTests(DatabaseFixture fixture)
    {
        _client = fixture.CreateAuthorizedClient();
        _connectionString = fixture.TenantConnectionString;
    }

    [Fact]
    public async Task Upload_StoresThePhotoAgainstTheResource()
    {
        var person = await TestHelpers.CreatePersonAsync(_client);

        var response = await _client.PostAsync(
            $"/api/resources/{person.Id}/photo",
            Multipart(TestImageFactory.Png(10, 10), "image/png", "me.png"));

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("success").GetBoolean().Should().BeTrue();
        body.GetProperty("metadata").GetProperty("fileName").GetString().Should().Be("me.png");

        var row = await ReadPhotoAsync(person.Id);
        row.Should().NotBeNull();
        row!.ContentType.Should().Be("image/png");
        row.Width.Should().Be(10);
        row.Height.Should().Be(10);
    }

    [Fact]
    public async Task Upload_ReplacesThePreviousPhoto()
    {
        var person = await TestHelpers.CreatePersonAsync(_client);
        (await _client.PostAsync($"/api/resources/{person.Id}/photo",
            Multipart(TestImageFactory.Png(10, 10), "image/png", "one.png"))).EnsureSuccessStatusCode();
        var first = await ReadPhotoAsync(person.Id);

        (await _client.PostAsync($"/api/resources/{person.Id}/photo",
            Multipart(TestImageFactory.Jpeg(12, 8), "image/jpeg", "two.jpg"))).EnsureSuccessStatusCode();

        (await CountPhotosAsync(person.Id)).Should().Be(1);
        var second = await ReadPhotoAsync(person.Id);
        second!.ContentType.Should().Be("image/jpeg");
        second.Checksum.Should().NotBe(first!.Checksum);
    }

    [Fact]
    public async Task Get_ReturnsTheBytesWithAnETag_And304WhenUnchanged()
    {
        var person = await TestHelpers.CreatePersonAsync(_client);
        var png = TestImageFactory.Png(10, 10);
        (await _client.PostAsync($"/api/resources/{person.Id}/photo",
            Multipart(png, "image/png", "me.png"))).EnsureSuccessStatusCode();

        var get = await _client.GetAsync($"/api/resources/{person.Id}/photo");
        get.StatusCode.Should().Be(HttpStatusCode.OK);
        get.Content.Headers.ContentType!.MediaType.Should().Be("image/png");
        (await get.Content.ReadAsByteArrayAsync()).Should().Equal(png);
        var eTag = get.Headers.ETag!.Tag;

        using var conditional = new HttpRequestMessage(HttpMethod.Get, $"/api/resources/{person.Id}/photo");
        conditional.Headers.TryAddWithoutValidation("If-None-Match", eTag);
        (await _client.SendAsync(conditional)).StatusCode.Should().Be(HttpStatusCode.NotModified);
    }

    [Fact]
    public async Task Metadata_IsNullWithoutAPhoto_AndDescribesItAfterwards()
    {
        var person = await TestHelpers.CreatePersonAsync(_client);

        var before = await _client.GetAsync($"/api/resources/{person.Id}/photo/metadata");
        before.StatusCode.Should().Be(HttpStatusCode.OK);
        (await before.Content.ReadAsStringAsync()).Trim().Should().Be("null");

        (await _client.PostAsync($"/api/resources/{person.Id}/photo",
            Multipart(TestImageFactory.Png(10, 10), "image/png", "me.png"))).EnsureSuccessStatusCode();

        var after = await _client.GetFromJsonAsync<JsonElement>($"/api/resources/{person.Id}/photo/metadata");
        after.GetProperty("mimeType").GetString().Should().Be("image/png");
        after.GetProperty("widthPx").GetInt32().Should().Be(10);
    }

    [Fact]
    public async Task Delete_RemovesThePhoto_AndASecondDeleteIs404()
    {
        var person = await TestHelpers.CreatePersonAsync(_client);
        (await _client.PostAsync($"/api/resources/{person.Id}/photo",
            Multipart(TestImageFactory.Png(10, 10), "image/png", "me.png"))).EnsureSuccessStatusCode();

        (await _client.DeleteAsync($"/api/resources/{person.Id}/photo")).StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await CountPhotosAsync(person.Id)).Should().Be(0);
        (await _client.GetAsync($"/api/resources/{person.Id}/photo")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await _client.DeleteAsync($"/api/resources/{person.Id}/photo")).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task UnknownResource_Is404OnEveryVerb()
    {
        var missing = Guid.NewGuid();
        (await _client.PostAsync($"/api/resources/{missing}/photo",
            Multipart(TestImageFactory.Png(10, 10), "image/png", "me.png"))).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await _client.GetAsync($"/api/resources/{missing}/photo")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await _client.GetAsync($"/api/resources/{missing}/photo/metadata")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await _client.DeleteAsync($"/api/resources/{missing}/photo")).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Upload_IsRefusedWhenTheTypeHasPhotosOff_AndSwitchingOffHidesAStoredPhoto()
    {
        var type = await TestHelpers.CreateResourceTypeAsync(_client);
        var created = await _client.PostAsJsonAsync("/api/resources", new CreateResourceRequest
        {
            ResourceTypeKey = type.Key,
            Name = $"Mach-{Guid.NewGuid():N}"[..20],
            AllocationMode = AllocationModes.Exclusive,
        });
        created.StatusCode.Should().Be(HttpStatusCode.Created);
        var machine = (await created.Content.ReadFromJsonAsync<ResourceInfo>(TestHelpers.JsonOpts))!;

        // Off by default for a tenant-made type: the upload is a conflict, not a validation error.
        var refused = await _client.PostAsync($"/api/resources/{machine.Id}/photo",
            Multipart(TestImageFactory.Png(10, 10), "image/png", "m.png"));
        refused.StatusCode.Should().Be(HttpStatusCode.Conflict);

        (await _client.PutAsJsonAsync($"/api/resource-types/{type.Id}",
            new UpdateResourceTypeRequest { PhotosEnabled = true })).EnsureSuccessStatusCode();
        (await _client.PostAsync($"/api/resources/{machine.Id}/photo",
            Multipart(TestImageFactory.Png(10, 10), "image/png", "m.png"))).EnsureSuccessStatusCode();
        (await _client.GetFromJsonAsync<ResourceInfo>($"/api/resources/{machine.Id}", TestHelpers.JsonOpts))!
            .PhotoChecksum.Should().NotBeNull();

        // Off again: the bytes stay, the read reports no photo.
        (await _client.PutAsJsonAsync($"/api/resource-types/{type.Id}",
            new UpdateResourceTypeRequest { PhotosEnabled = false })).EnsureSuccessStatusCode();
        (await _client.GetFromJsonAsync<ResourceInfo>($"/api/resources/{machine.Id}", TestHelpers.JsonOpts))!
            .PhotoChecksum.Should().BeNull();
        (await CountPhotosAsync(machine.Id)).Should().Be(1);
    }

    [Fact]
    public async Task Upload_RejectsANonImage()
    {
        var person = await TestHelpers.CreatePersonAsync(_client);
        var response = await _client.PostAsync($"/api/resources/{person.Id}/photo",
            Multipart("not an image"u8.ToArray(), "image/png", "me.png"));
        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await CountPhotosAsync(person.Id)).Should().Be(0);
    }

    [Fact]
    public async Task Upload_RejectsAPhotoOverThePhotoCap_EvenWhenTheGeneralLimitAllowsIt()
    {
        // The tenant's general upload limit (10 MB by default) is for floorplans; a photo has
        // its own, lower cap. A valid PNG header followed by padding is enough to measure it.
        var person = await TestHelpers.CreatePersonAsync(_client);
        var png = TestImageFactory.Png(10, 10);
        var oversized = new byte[AssetStorageService.PhotoMaxBytes + 1];
        png.CopyTo(oversized, 0);

        var response = await _client.PostAsync($"/api/resources/{person.Id}/photo",
            Multipart(oversized, "image/png", "big.png"));

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await CountPhotosAsync(person.Id)).Should().Be(0);
    }

    [Fact]
    public async Task ResourceRead_ReportsThePhotoChecksum()
    {
        var person = await TestHelpers.CreatePersonAsync(_client);
        person.PhotoChecksum.Should().BeNull();

        (await _client.PostAsync($"/api/resources/{person.Id}/photo",
            Multipart(TestImageFactory.Png(10, 10), "image/png", "me.png"))).EnsureSuccessStatusCode();

        var byId = await _client.GetFromJsonAsync<ResourceInfo>($"/api/resources/{person.Id}", TestHelpers.JsonOpts);
        byId!.PhotoChecksum.Should().Be((await ReadPhotoAsync(person.Id))!.Checksum);

        // The list projects the same columns.
        var list = await _client.GetFromJsonAsync<JsonElement>(
            $"/api/resources?resourceTypeKey=person&search={person.Name}", TestHelpers.JsonOpts);
        var items = list.ValueKind == JsonValueKind.Array ? list : list.GetProperty("items");
        items.EnumerateArray().Single(i => i.GetProperty("id").GetGuid() == person.Id)
            .GetProperty("photoChecksum").GetString().Should().Be(byId.PhotoChecksum);
    }

    [Fact]
    public async Task Search_ReportsThePhotoChecksumOnAResourceHit()
    {
        var marker = $"Photoperson{Guid.NewGuid():N}"[..20];
        var person = await TestHelpers.CreatePersonAsync(_client, marker);
        (await _client.PostAsync($"/api/resources/{person.Id}/photo",
            Multipart(TestImageFactory.Png(10, 10), "image/png", "me.png"))).EnsureSuccessStatusCode();

        var response = await _client.GetFromJsonAsync<SearchResponse>(
            $"/api/search?q={marker}", TestHelpers.JsonOpts);

        var hit = response!.Results.Single(r => r.Type == "resource" && r.Id == person.Id);
        hit.PhotoChecksum.Should().Be((await ReadPhotoAsync(person.Id))!.Checksum);
    }

    private async Task<PhotoRow?> ReadPhotoAsync(Guid resourceId)
    {
        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(@"
            SELECT content_type, checksum_sha256, width_px, height_px
            FROM assets
            WHERE tenant_id = @tenantId AND owner_type = 'resource'
              AND owner_id = @resourceId AND asset_type = 'photo'", conn);
        cmd.Parameters.AddWithValue("tenantId", TenantId);
        cmd.Parameters.AddWithValue("resourceId", resourceId);
        await using var reader = await cmd.ExecuteReaderAsync();
        if (!await reader.ReadAsync()) return null;
        return new PhotoRow(reader.GetString(0), reader.GetString(1), reader.GetInt32(2), reader.GetInt32(3));
    }

    private async Task<int> CountPhotosAsync(Guid resourceId)
    {
        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(@"
            SELECT COUNT(*) FROM assets
            WHERE tenant_id = @tenantId AND owner_type = 'resource'
              AND owner_id = @resourceId AND asset_type = 'photo'", conn);
        cmd.Parameters.AddWithValue("tenantId", TenantId);
        cmd.Parameters.AddWithValue("resourceId", resourceId);
        return Convert.ToInt32(await cmd.ExecuteScalarAsync());
    }

    private static MultipartFormDataContent Multipart(byte[] bytes, string mimeType, string filename)
    {
        var content = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue(mimeType);
        content.Add(file, "file", filename);
        return content;
    }

    private sealed record PhotoRow(string ContentType, string Checksum, int Width, int Height);
}
