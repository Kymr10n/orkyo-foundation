namespace Api.Constants;

/// <summary>
/// Keys for well-known <c>HttpContext.Items</c> entries. The product middleware
/// (SaaS <c>TenantMiddleware</c>, Community <c>SingleTenantMiddleware</c>) writes the resolved
/// <c>OrgContext</c>; foundation code (<c>HttpContextOrgContextAccessor</c>,
/// <c>TenantContextAccessExtensions</c>, <c>ContextEnrichmentMiddleware</c>) reads it. Writer and reader live in different repos, so both sides must reference
/// these constants — a raw literal on either side breaks tenant resolution at runtime
/// with no compile error.
/// </summary>
public static class HttpContextItemKeys
{
    public const string OrgContext = "OrgContext";

    /// <summary>The authenticated BFF session's CSRF token, set by the cookie handler and read by
    /// <c>CsrfMiddleware</c>.</summary>
    public const string BffCsrfToken = "BffCsrfToken";
}
