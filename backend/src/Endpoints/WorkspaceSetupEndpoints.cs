using Api.Helpers;
using Api.Middleware;
using Api.Models;
using Api.Services;
using FluentValidation;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

namespace Api.Endpoints;

/// <summary>The first-login setup step. Administrators only: it decides what the workspace manages.</summary>
public static class WorkspaceSetupEndpoints
{
    public static void MapWorkspaceSetupEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/workspace-setup")
            .WithTags("WorkspaceSetup")
            .RequireAuthorization()
            .RequireAdminArea();

        group.MapGet("/", async (IWorkspaceSetupService service, CancellationToken ct) =>
            Results.Ok(await service.GetStatusAsync(ct)))
            .WithName("GetWorkspaceSetup")
            .WithSummary("Whether the first-login setup step is still open");

        group.MapPost("/", (
            CompleteWorkspaceSetupRequest request,
            IValidator<CompleteWorkspaceSetupRequest> validator,
            IWorkspaceSetupService service,
            CancellationToken ct) =>
            EndpointHelpers.ExecuteAsync(request, validator,
                async () => Results.Ok(await service.CompleteAsync(request, ct))))
            .WithName("CompleteWorkspaceSetup")
            .WithSummary("Activate the chosen catalog types and close the setup step");
    }
}
