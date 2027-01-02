namespace Api.Models;

/// <summary>Whether the first-login setup step is still open for this workspace.</summary>
public sealed record WorkspaceSetupStatus
{
    public required bool Required { get; init; }
}

/// <summary>The choice made on the setup step. An empty list keeps the workspace empty.</summary>
public sealed record CompleteWorkspaceSetupRequest
{
    public required List<string> ResourceTypeKeys { get; init; }
}
