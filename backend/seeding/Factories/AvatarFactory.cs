using System.Buffers.Binary;
using System.Security.Cryptography;
using Npgsql;
using NpgsqlTypes;

namespace Orkyo.Foundation.Seed.Factories;

/// <summary>
/// Gives every seeded person a photo: one of the embedded <c>Avatars/*.png</c> files (see the
/// README there), round-robin in name order of the files, written as a resource-owned
/// <c>photo</c> asset (migration 2030). Plaintext like the floorplan assets: the seed writes
/// no encryption envelope, which the repository reads as a legacy row.
/// </summary>
public static class AvatarFactory
{
    public static async Task<int> SeedPersonPhotosAsync(
        NpgsqlConnection conn, Guid tenantId, IReadOnlyList<PeopleFactories.SeededPerson> people)
    {
        var avatars = LoadEmbeddedAvatars();
        if (avatars.Count == 0 || people.Count == 0) return 0;

        var now = DateTime.UtcNow;
        var count = 0;
        using var writer = await conn.BeginBinaryImportAsync(
            "COPY public.assets (id, tenant_id, owner_type, owner_id, asset_type, file_name, " +
            "content_type, size_bytes, checksum_sha256, width_px, height_px, storage_kind, data, " +
            "created_at, updated_at) FROM STDIN (FORMAT BINARY)");
        for (var i = 0; i < people.Count; i++)
        {
            var avatar = avatars[i % avatars.Count];
            await writer.StartRowAsync();
            await writer.WriteAsync(Guid.NewGuid(), NpgsqlDbType.Uuid);
            await writer.WriteAsync(tenantId, NpgsqlDbType.Uuid);
            await writer.WriteAsync("resource", NpgsqlDbType.Varchar);
            await writer.WriteAsync(people[i].ResourceId, NpgsqlDbType.Uuid);
            await writer.WriteAsync("photo", NpgsqlDbType.Varchar);
            await writer.WriteAsync(avatar.FileName, NpgsqlDbType.Varchar);
            await writer.WriteAsync("image/png", NpgsqlDbType.Varchar);
            await writer.WriteAsync((long)avatar.Bytes.Length, NpgsqlDbType.Bigint);
            await writer.WriteAsync(avatar.Checksum, NpgsqlDbType.Varchar);
            await writer.WriteAsync(avatar.Width, NpgsqlDbType.Integer);
            await writer.WriteAsync(avatar.Height, NpgsqlDbType.Integer);
            await writer.WriteAsync("postgres", NpgsqlDbType.Varchar);
            await writer.WriteAsync(avatar.Bytes, NpgsqlDbType.Bytea);
            await writer.WriteAsync(now, NpgsqlDbType.TimestampTz);
            await writer.WriteAsync(now, NpgsqlDbType.TimestampTz);
            count++;
        }
        await writer.CompleteAsync();
        return count;
    }

    private sealed record Avatar(string FileName, byte[] Bytes, string Checksum, int Width, int Height);

    /// <summary>Every embedded <c>Avatars/*.png</c>, in file-name order so the assignment is repeatable.</summary>
    private static List<Avatar> LoadEmbeddedAvatars()
    {
        var asm = typeof(AvatarFactory).Assembly;
        var names = asm.GetManifestResourceNames()
            .Where(n => n.Contains(".Avatars.", StringComparison.Ordinal) && n.EndsWith(".png", StringComparison.Ordinal))
            .OrderBy(n => n, StringComparer.Ordinal);

        var avatars = new List<Avatar>();
        foreach (var name in names)
        {
            using var stream = asm.GetManifestResourceStream(name)!;
            using var ms = new MemoryStream();
            stream.CopyTo(ms);
            var bytes = ms.ToArray();
            var (width, height) = ReadPngSize(bytes);
            // The manifest name is dot-separated; the file name is what comes after "Avatars.".
            var fileName = name[(name.LastIndexOf(".Avatars.", StringComparison.Ordinal) + ".Avatars.".Length)..];
            avatars.Add(new Avatar(fileName, bytes, Convert.ToHexStringLower(SHA256.HashData(bytes)), width, height));
        }
        return avatars;
    }

    /// <summary>Width and height from the IHDR chunk, which every PNG opens with (bytes 16–23, big-endian).</summary>
    private static (int Width, int Height) ReadPngSize(byte[] png)
    {
        if (png.Length < 24 || png[1] != (byte)'P' || png[2] != (byte)'N' || png[3] != (byte)'G')
            throw new InvalidOperationException("An embedded avatar is not a PNG file.");
        return (
            (int)BinaryPrimitives.ReadUInt32BigEndian(png.AsSpan(16, 4)),
            (int)BinaryPrimitives.ReadUInt32BigEndian(png.AsSpan(20, 4)));
    }
}
