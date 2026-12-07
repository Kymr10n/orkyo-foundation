using System.Security.Cryptography;
using Api.Helpers;
using Api.Models;
using Api.Repositories;
using Api.Security.Quotas;

namespace Api.Services;

public interface IAssetStorageService
{
    Task<ImageAssetMetadataInfo?> GetSiteFloorplanMetadataAsync(
        Guid tenantId,
        Guid siteId,
        CancellationToken ct = default);

    Task<AssetDownloadInfo?> GetSiteFloorplanDownloadAsync(
        Guid tenantId,
        Guid siteId,
        CancellationToken ct = default);

    Task<ImageAssetMetadataInfo> UploadSiteFloorplanAsync(
        Guid tenantId,
        Guid siteId,
        UploadImageRequest request,
        Guid? userId,
        CancellationToken ct = default);

    Task<bool> DeleteSiteFloorplanAsync(
        Guid tenantId,
        Guid siteId,
        CancellationToken ct = default);

    Task<ImageAssetMetadataInfo?> GetResourcePhotoMetadataAsync(
        Guid tenantId,
        Guid resourceId,
        CancellationToken ct = default);

    Task<AssetDownloadInfo?> GetResourcePhotoDownloadAsync(
        Guid tenantId,
        Guid resourceId,
        CancellationToken ct = default);

    Task<ImageAssetMetadataInfo> UploadResourcePhotoAsync(
        Guid tenantId,
        Guid resourceId,
        UploadImageRequest request,
        Guid? userId,
        CancellationToken ct = default);

    Task<bool> DeleteResourcePhotoAsync(
        Guid tenantId,
        Guid resourceId,
        CancellationToken ct = default);
}

/// <summary>
/// Images owned by one entity, one per (owner, kind): a site's floorplan, a resource's photo.
/// Both go through the same validate → quota → upsert path; what differs is the owner table,
/// the asset type and the size cap.
/// </summary>
public class AssetStorageService(
    IAssetRepository assetRepository,
    ITenantSettingsService settingsService,
    IQuotaEnforcer quotaEnforcer,
    IQuotaUsageRollup quotaUsageRollup,
    ILogger<AssetStorageService> logger) : IAssetStorageService
{
    /// <summary>
    /// A photo is shown as a thumbnail in lists and in the search, and the client scales it
    /// down before sending. This cap is the server's backstop against a client that does not,
    /// below the tenant's general upload limit which is sized for floorplans.
    /// </summary>
    public const int PhotoMaxBytes = 2 * 1024 * 1024;

    private static readonly ImageKind Floorplan = new(
        AssetOwnerTypes.Site, AssetTypes.Floorplan, OwnerLabel: "Site", FallbackFileStem: "floorplan", MaxBytes: null);

    private static readonly ImageKind Photo = new(
        AssetOwnerTypes.Resource, AssetTypes.Photo, OwnerLabel: "Resource", FallbackFileStem: "photo", MaxBytes: PhotoMaxBytes);

    public Task<ImageAssetMetadataInfo?> GetSiteFloorplanMetadataAsync(Guid tenantId, Guid siteId, CancellationToken ct = default)
        => GetMetadataAsync(Floorplan, tenantId, siteId, ct);

    public Task<AssetDownloadInfo?> GetSiteFloorplanDownloadAsync(Guid tenantId, Guid siteId, CancellationToken ct = default)
        => GetDownloadAsync(Floorplan, tenantId, siteId, ct);

    public Task<ImageAssetMetadataInfo> UploadSiteFloorplanAsync(
        Guid tenantId, Guid siteId, UploadImageRequest request, Guid? userId, CancellationToken ct = default)
        => UploadAsync(Floorplan, tenantId, siteId, request, userId, ct);

    public Task<bool> DeleteSiteFloorplanAsync(Guid tenantId, Guid siteId, CancellationToken ct = default)
        => DeleteAsync(Floorplan, tenantId, siteId, ct);

    public Task<ImageAssetMetadataInfo?> GetResourcePhotoMetadataAsync(Guid tenantId, Guid resourceId, CancellationToken ct = default)
        => GetMetadataAsync(Photo, tenantId, resourceId, ct);

    public Task<AssetDownloadInfo?> GetResourcePhotoDownloadAsync(Guid tenantId, Guid resourceId, CancellationToken ct = default)
        => GetDownloadAsync(Photo, tenantId, resourceId, ct);

    public Task<ImageAssetMetadataInfo> UploadResourcePhotoAsync(
        Guid tenantId, Guid resourceId, UploadImageRequest request, Guid? userId, CancellationToken ct = default)
        => UploadAsync(Photo, tenantId, resourceId, request, userId, ct);

    public Task<bool> DeleteResourcePhotoAsync(Guid tenantId, Guid resourceId, CancellationToken ct = default)
        => DeleteAsync(Photo, tenantId, resourceId, ct);

    private async Task<ImageAssetMetadataInfo?> GetMetadataAsync(ImageKind kind, Guid tenantId, Guid ownerId, CancellationToken ct)
    {
        await EnsureOwnerAsync(kind, ownerId, ct);
        var asset = await assetRepository.GetForOwnerAsync(tenantId, kind.OwnerType, ownerId, kind.AssetType, ct);
        return asset is null ? null : ToMetadata(asset);
    }

    private async Task<AssetDownloadInfo?> GetDownloadAsync(ImageKind kind, Guid tenantId, Guid ownerId, CancellationToken ct)
    {
        await EnsureOwnerAsync(kind, ownerId, ct);
        return await assetRepository.GetDownloadForOwnerAsync(tenantId, kind.OwnerType, ownerId, kind.AssetType, ct);
    }

    private async Task<ImageAssetMetadataInfo> UploadAsync(
        ImageKind kind, Guid tenantId, Guid ownerId, UploadImageRequest request, Guid? userId, CancellationToken ct)
    {
        await EnsureOwnerAsync(kind, ownerId, ct);
        // The type's switch gates writes only: a photo stored before the switch went off is kept,
        // and the reads hide it by joining the flag themselves.
        if (kind == Photo && !await assetRepository.ResourceAcceptsPhotoAsync(ownerId, ct))
            throw new ConflictException("This resource type does not carry photos. Switch photos on for the type first.");

        var settings = await settingsService.GetSettingsAsync(ct);
        var validated = await ValidateImageAsync(kind, request, settings, ct);

        // Storage quota: delta-aware (upsert may replace an existing asset).
        // currentTotal - existingSize gives the baseline; requestedIncrement = new file size.
        var existingAsset = await assetRepository.GetForOwnerAsync(tenantId, kind.OwnerType, ownerId, kind.AssetType, ct);
        var existingBytes = existingAsset?.SizeBytes ?? 0L;
        var currentTotal = await assetRepository.GetTotalSizeBytesAsync(tenantId, ct);
        await quotaEnforcer.EnsureWithinLimitAsync(
            QuotaResourceTypes.StorageBytes,
            currentTotal - existingBytes,
            validated.Data.LongLength,
            ct);

        var asset = await assetRepository.UpsertPostgresAssetAsync(
            tenantId,
            kind.OwnerType,
            ownerId,
            kind.AssetType,
            SanitizeFileName(request.FileName, kind.FallbackFileStem, validated.Extension),
            validated.ContentType,
            validated.Data,
            validated.ChecksumSha256,
            validated.WidthPx,
            validated.HeightPx,
            userId,
            ct);

        await quotaUsageRollup.RecordDeltaAsync(QuotaResourceTypes.StorageBytes, asset.SizeBytes - existingBytes, ct);

        logger.LogInformation(
            "Stored {AssetType} asset {AssetId} for {OwnerType} {OwnerId}: {Size} bytes, {ContentType}, {Width}x{Height}",
            kind.AssetType, asset.Id, kind.OwnerType, ownerId, asset.SizeBytes, asset.ContentType, asset.WidthPx, asset.HeightPx);

        return ToMetadata(asset);
    }

    private async Task<bool> DeleteAsync(ImageKind kind, Guid tenantId, Guid ownerId, CancellationToken ct)
    {
        await EnsureOwnerAsync(kind, ownerId, ct);

        var existingAsset = await assetRepository.GetForOwnerAsync(tenantId, kind.OwnerType, ownerId, kind.AssetType, ct);
        var deleted = await assetRepository.DeleteForOwnerAsync(tenantId, kind.OwnerType, ownerId, kind.AssetType, ct);
        if (deleted && existingAsset is not null)
            await quotaUsageRollup.RecordDeltaAsync(QuotaResourceTypes.StorageBytes, -existingAsset.SizeBytes, ct);
        return deleted;
    }

    private async Task EnsureOwnerAsync(ImageKind kind, Guid ownerId, CancellationToken ct)
    {
        if (!await assetRepository.OwnerExistsAsync(kind.OwnerType, ownerId, ct))
            throw new NotFoundException(kind.OwnerLabel, ownerId);
    }

    private static async Task<ValidatedImage> ValidateImageAsync(
        ImageKind kind,
        UploadImageRequest file,
        TenantSettings settings,
        CancellationToken ct)
    {
        FloorplanUploadValidationPolicy.AssertNonEmpty(file.ContentLength);
        FloorplanUploadValidationPolicy.AssertWithinSizeLimit(file.ContentLength, settings.Upload_MaxFileSizeMb);
        if (kind.MaxBytes is { } maxBytes && file.ContentLength > maxBytes)
            throw new ArgumentException($"File size exceeds maximum of {maxBytes / (1024 * 1024)}MB for a {kind.AssetType}");

        byte[] data;
        await using (var input = file.Content)
        using (var ms = new MemoryStream())
        {
            await input.CopyToAsync(ms, ct);
            data = ms.ToArray();
        }

        var detectedMimeType = ImageHeaderReader.DetectMimeType(data)
            ?? throw new ArgumentException("File is not a recognised image format");

        var allowedMimeTypes = FloorplanUploadValidationPolicy.ParseAllowedMimeTypes(settings.Upload_AllowedMimeTypes);
        FloorplanUploadValidationPolicy.AssertMimeAllowed(detectedMimeType, allowedMimeTypes);

        if (!FloorplanMimeExtensionPolicy.TryGetExtensionForMime(detectedMimeType, out var extension))
            throw new ArgumentException($"Unsupported image format: {detectedMimeType}");

        if (!ImageHeaderReader.TryGetDimensions(data, out var width, out var height))
            throw new ArgumentException("Could not read image dimensions");

        var checksum = Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();
        return new ValidatedImage(data, detectedMimeType, extension, checksum, width, height);
    }

    private static string SanitizeFileName(string fileName, string fallbackStem, string fallbackExtension)
    {
        var name = Path.GetFileName(fileName);
        if (string.IsNullOrWhiteSpace(name))
            return $"{fallbackStem}{fallbackExtension}";

        var invalid = Path.GetInvalidFileNameChars();
        var sanitized = new string(name.Select(c => invalid.Contains(c) ? '_' : c).ToArray()).Trim();
        if (string.IsNullOrWhiteSpace(sanitized))
            return $"{fallbackStem}{fallbackExtension}";

        return sanitized;
    }

    public static ImageAssetMetadataInfo ToMetadata(AssetInfo asset) => new()
    {
        AssetId = asset.Id,
        FileName = asset.FileName,
        MimeType = asset.ContentType,
        FileSizeBytes = asset.SizeBytes,
        ChecksumSha256 = asset.ChecksumSha256,
        WidthPx = asset.WidthPx ?? 0,
        HeightPx = asset.HeightPx ?? 0,
        UploadedAt = asset.UpdatedAt,
        UploadedByUserId = asset.UpdatedByUserId ?? asset.CreatedByUserId,
    };

    /// <summary>One kind of owned image. <paramref name="MaxBytes"/> null means the tenant's general upload limit alone applies.</summary>
    private sealed record ImageKind(string OwnerType, string AssetType, string OwnerLabel, string FallbackFileStem, int? MaxBytes);

    private sealed record ValidatedImage(
        byte[] Data,
        string ContentType,
        string Extension,
        string ChecksumSha256,
        int WidthPx,
        int HeightPx);
}
