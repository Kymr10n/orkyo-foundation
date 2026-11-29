namespace Api.Services;

/// <summary>
/// The <see cref="OrgContext"/> of a scope that has no HTTP request: a
/// <see cref="BackgroundDispatcher"/> scope carries the request's tenant over on it, so a
/// tenant-branded mail sent from there keeps its branding. Inside a request the accessor reads
/// <c>HttpContext.Items</c> instead and this stays empty.
/// </summary>
public sealed class OrgContextHolder
{
    public OrgContext? Current { get; private set; }

    public void Set(OrgContext? org) => Current = org;
}
