using Api.Services;
using Microsoft.Extensions.DependencyInjection;

namespace Api.Configuration;

/// <summary>
/// The registrations only a product can supply: how to reach its databases, which tenant a
/// request belongs to, and the deployment-wide configuration. Foundation cannot default them,
/// so a host that forgets one must fail at startup, not with a 500 on the first request that
/// needs it. Checked when the endpoints are mapped — after the product's own registrations,
/// before the first request — without resolving anything.
/// </summary>
internal static class ProductSeams
{
    internal static readonly Type[] Required =
    [
        typeof(IDbConnectionFactory),
        typeof(IOrgDbConnectionFactory),
        typeof(OrgContext),
        typeof(DeploymentConfig),
        typeof(ITenantResolver),
    ];

    internal static void Require(IServiceProvider services)
    {
        var isService = services.GetRequiredService<IServiceProviderIsService>();
        var missing = Required.Where(t => !isService.IsService(t)).Select(t => t.Name).ToList();
        if (missing.Count > 0)
            throw new InvalidOperationException(
                $"Foundation requires a registration for {string.Join(", ", missing)}; " +
                "the product's Program.cs must add it before MapFoundationEndpoints().");
    }
}
