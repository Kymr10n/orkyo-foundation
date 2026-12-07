namespace Api.Models;

/// <summary>
/// Represents a search result from the global search.
/// </summary>
public record SearchResult
{
    public required string Type { get; init; }
    public required Guid Id { get; init; }
    public required string Title { get; init; }
    public string? Subtitle { get; init; }
    public Guid? SiteId { get; init; }
    public double Score { get; init; }
    public DateTime UpdatedAt { get; init; }
    /// <summary>Vestigial: always CanRead=true / CanEdit=false and unread by any client.
    /// Kept because it is part of the released response contract.</summary>
    public required SearchResultPermissions Permissions { get; init; }
    /// <summary>
    /// The resource type key for resource results ("space", "person", "tool", or a
    /// tenant-defined one), and for group results the type the group holds. Null otherwise.
    /// The client routes and labels from this — the backend no longer computes a route,
    /// because it does not own the frontend's URL structure and its guesses had drifted.
    /// </summary>
    public string? ResourceTypeKey { get; init; }
    /// <summary>
    /// For resource results: the SHA-256 of the resource's photo, null when it has none (and for
    /// every other result). The client shows the photo in place of the type icon and keys its
    /// cache on the value. See <see cref="ResourceInfo.PhotoChecksum"/>.
    /// </summary>
    public string? PhotoChecksum { get; init; }
}


public record SearchResultPermissions
{
    public bool CanRead { get; init; } = true;
    public bool CanEdit { get; init; }
}

public record SearchResponse
{
    public required string Query { get; init; }
    public required List<SearchResult> Results { get; init; }
}
