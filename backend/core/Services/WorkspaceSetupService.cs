using Api.Models;
using Api.Repositories;

namespace Api.Services;

/// <summary>
/// The first-login setup step: an administrator either keeps the workspace empty or switches on
/// entries of the resource type catalog. It is offered once per workspace.
/// </summary>
public interface IWorkspaceSetupService
{
    Task<WorkspaceSetupStatus> GetStatusAsync(CancellationToken ct = default);

    /// <summary>Activates the chosen catalog types, then closes the step. Safe to repeat.</summary>
    Task<WorkspaceSetupStatus> CompleteAsync(CompleteWorkspaceSetupRequest request, CancellationToken ct = default);
}

public class WorkspaceSetupService(
    IResourceTypeRepository typeRepository,
    ITenantSettingsRepository settingsRepository,
    IResourceTypeCatalogService catalogService) : IWorkspaceSetupService
{
    /// <summary>
    /// A marker row, deliberately not a <see cref="TenantSettings"/> property: it is not a
    /// parameter an administrator configures. "No types exist" alone cannot close the step,
    /// because an empty workspace is a valid choice.
    /// </summary>
    internal const string CompletedKey = "onboarding.workspace_setup_completed";
    private const string Category = "onboarding";

    public async Task<WorkspaceSetupStatus> GetStatusAsync(CancellationToken ct = default)
    {
        // Any type row, active or not, means the workspace was set up another way: a starter
        // template, an import, or an administrator who went to the catalog directly.
        var required = (await typeRepository.GetAllAsync(ct)).Count == 0
            && !(await settingsRepository.GetAllAsync(ct)).ContainsKey(CompletedKey);
        return new WorkspaceSetupStatus { Required = required };
    }

    public async Task<WorkspaceSetupStatus> CompleteAsync(
        CompleteWorkspaceSetupRequest request, CancellationToken ct = default)
    {
        foreach (var key in request.ResourceTypeKeys.Distinct(StringComparer.Ordinal))
            await catalogService.ActivateAsync(key, ct);

        // Last, so a failed activation leaves the choice retryable.
        await settingsRepository.UpsertAsync(CompletedKey, "true", Category, ct);
        return new WorkspaceSetupStatus { Required = false };
    }
}
