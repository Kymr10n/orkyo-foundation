namespace Api.Services;

// Neutral tenant identity. Foundation carries NO commercial/tier concept here —
// tier/quota/entitlement resolution lives behind IQuotaEnforcer / IFeatureGate,
// which the SaaS edition implements and Community satisfies with allow-all.
public interface ITenantResolver
{
    Task<OrgContext?> ResolveTenantAsync(string? subdomain, string? tenantHeader, CancellationToken ct = default);

    /// <summary>Evict a cached tenant entry (e.g. after status change).</summary>
    void InvalidateCache(string slug);
}
