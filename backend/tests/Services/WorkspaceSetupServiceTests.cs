using Api.Models;
using Api.Repositories;
using Api.Services;
using Moq;

namespace Orkyo.Foundation.Tests.Services;

/// <summary>When the first-login step is offered, and that only a finished choice closes it.</summary>
public class WorkspaceSetupServiceTests
{
    private readonly Mock<IResourceTypeRepository> _types = new();
    private readonly Mock<ITenantSettingsRepository> _settings = new();
    private readonly Mock<IResourceTypeCatalogService> _catalog = new();

    private WorkspaceSetupService Service(List<ResourceTypeInfo>? types = null, bool completed = false)
    {
        _types.Setup(t => t.GetAllAsync(It.IsAny<CancellationToken>())).ReturnsAsync(types ?? []);
        _settings.Setup(s => s.GetAllAsync(It.IsAny<CancellationToken>())).ReturnsAsync(
            completed ? new() { [WorkspaceSetupService.CompletedKey] = "true" } : []);
        return new WorkspaceSetupService(_types.Object, _settings.Object, _catalog.Object);
    }

    private void VerifyClosed(Times times) => _settings.Verify(s => s.UpsertAsync(
        WorkspaceSetupService.CompletedKey, "true", It.IsAny<string>(), It.IsAny<CancellationToken>()), times);

    [Fact]
    public async Task Status_IsRequired_ForAnUntouchedWorkspace() =>
        Assert.True((await Service().GetStatusAsync()).Required);

    [Fact]
    public async Task Status_IsNotRequired_OnceCompleted_EvenWithNoTypes() =>
        Assert.False((await Service(completed: true).GetStatusAsync()).Required);

    [Fact]
    public async Task Complete_WithNoKeys_ClosesTheStep_AndActivatesNothing()
    {
        var status = await Service().CompleteAsync(new() { ResourceTypeKeys = [] });

        Assert.False(status.Required);
        _catalog.VerifyNoOtherCalls();
        VerifyClosed(Times.Once());
    }

    [Fact]
    public async Task Complete_ActivatesEachChosenTypeOnce()
    {
        await Service().CompleteAsync(new() { ResourceTypeKeys = ["mill", "person", "mill"] });

        _catalog.Verify(c => c.ActivateAsync("mill", It.IsAny<CancellationToken>()), Times.Once);
        _catalog.Verify(c => c.ActivateAsync("person", It.IsAny<CancellationToken>()), Times.Once);
        VerifyClosed(Times.Once());
    }

    [Fact]
    public async Task Complete_LeavesTheStepOpen_WhenAnActivationFails()
    {
        _catalog.Setup(c => c.ActivateAsync("mill", It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("boom"));

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => Service().CompleteAsync(new() { ResourceTypeKeys = ["mill"] }));

        VerifyClosed(Times.Never());
    }
}
