using Api.Constants;
using Api.Services;
using Microsoft.AspNetCore.Http;

namespace Api.Middleware;

public static class TenantContextAccessExtensions
{
    public static OrgContext GetOrgContext(this HttpContext context)
    {
        return context.Items[HttpContextItemKeys.OrgContext] as OrgContext
            ?? throw new InvalidOperationException("Org context not available");
    }
}
