using Api.Helpers;
using Api.Middleware;
using Api.Models;
using Api.Security;
using Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

namespace Api.Endpoints;

/// <summary>
/// One photo per resource, the resource-owned twin of <see cref="FloorplanEndpoints"/>. The
/// bytes are fetched by the client with its session and shown from a blob URL, so a list of
/// resources reads one photo per row; that is why a download is not an audit event here.
/// </summary>
public static class ResourcePhotoEndpoints
{
    public static void MapResourcePhotoEndpoints(this WebApplication app)
    {
        var photo = app.MapGroup("/api/resources/{resourceId:guid}/photo")
            .RequireAuthorization()
            .RequireMemberReadEditorWrite();

        photo.MapPost("/", async (
            Guid resourceId,
            HttpContext ctx,
            ICurrentPrincipal principal,
            IAssetStorageService assetStorage,
            ITenantUserService tenantAudit,
            CancellationToken ct) =>
        {
            // Failures are AppExceptionHandler's: a missing resource is 404, a bad file 400, the rest 500.
            var tenant = ctx.GetOrgContext();
            var file = ctx.Request.Form.Files.GetFile("file");
            if (file is null || file.Length == 0)
                return ErrorResponses.BadRequest("No file uploaded");

            var userId = principal.UserIdOrNull;
            var metadata = await assetStorage.UploadResourcePhotoAsync(
                tenant.OrgId, resourceId,
                new UploadImageRequest
                {
                    Content = file.OpenReadStream(),
                    FileName = file.FileName,
                    ContentType = file.ContentType,
                    ContentLength = file.Length
                },
                userId, ct);

            await tenantAudit.RecordAuditEventAsync(
                ctx.GetOrgContext(), "resource_photo.upload", userId, "resource", resourceId.ToString(),
                new { metadata.FileName, metadata.MimeType, metadata.FileSizeBytes }, ct);

            return Results.Ok(new { success = true, metadata });
        })
        .DisableAntiforgery()
        .Accepts<IFormFile>("multipart/form-data")
        .DenyLockedAccount()
        .WithName("UploadResourcePhoto")
        .WithDescription("Upload the photo of a resource; replaces the previous one");

        photo.MapGet("/", async (
            Guid resourceId,
            HttpContext ctx,
            IAssetStorageService assetStorage,
            CancellationToken ct) =>
        {
            var tenant = ctx.GetOrgContext();

            var download = await assetStorage.GetResourcePhotoDownloadAsync(tenant.OrgId, resourceId, ct);
            if (download is null)
                return ErrorResponses.NotFoundMessage("No photo found for this resource");

            var asset = download.Metadata;
            var eTag = $"\"{asset.ChecksumSha256}\"";
            ctx.Response.Headers.ETag = eTag;
            ctx.Response.Headers.CacheControl = "private, max-age=300";
            ctx.Response.Headers.Append("Vary", "Cookie");
            ctx.Response.ContentLength = asset.SizeBytes;

            if (ctx.Request.Headers.TryGetValue("If-None-Match", out var ifNoneMatch)
                && ifNoneMatch.Any(v => string.Equals(v, eTag, StringComparison.Ordinal)))
                return Results.StatusCode(StatusCodes.Status304NotModified);

            return Results.Bytes(download.Data, asset.ContentType, asset.FileName);
        })
        .WithName("GetResourcePhoto")
        .WithDescription("Get the photo of a resource");

        photo.MapGet("/metadata", async (
            Guid resourceId,
            HttpContext ctx,
            IAssetStorageService assetStorage,
            CancellationToken ct) =>
        {
            var tenant = ctx.GetOrgContext();

            var metadata = await assetStorage.GetResourcePhotoMetadataAsync(tenant.OrgId, resourceId, ct);
            return metadata is null
                ? Results.Content("null", "application/json")
                : Results.Ok(metadata);
        })
        .WithName("GetResourcePhotoMetadata")
        .WithDescription("Get metadata information for a resource's photo");

        photo.MapDelete("/", async (
            Guid resourceId,
            HttpContext ctx,
            ICurrentPrincipal principal,
            IAssetStorageService assetStorage,
            ITenantUserService tenantAudit,
            CancellationToken ct) =>
        {
            var tenant = ctx.GetOrgContext();

            var deleted = await assetStorage.DeleteResourcePhotoAsync(tenant.OrgId, resourceId, ct);
            if (!deleted)
                return ErrorResponses.NotFoundMessage("No photo found for this resource");

            var userId = principal.UserIdOrNull;
            await tenantAudit.RecordAuditEventAsync(
                ctx.GetOrgContext(), "resource_photo.delete", userId, "resource", resourceId.ToString(), null, ct);

            return Results.NoContent();
        })
        .DenyLockedAccount()
        .WithName("DeleteResourcePhoto")
        .WithDescription("Delete the photo of a resource");
    }
}
