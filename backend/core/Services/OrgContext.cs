namespace Api.Services;

/// <summary>
/// The resolved tenant of the current request: which org am I operating on, where is its data,
/// and what lifecycle state is it in. The one request-scoped tenant type — the tenant middleware
/// of each product resolves it (<see cref="ITenantResolver"/>), stores it under
/// <c>HttpContextItemKeys.OrgContext</c>, and foundation reads it back through
/// <see cref="IOrgContextAccessor"/> or by injecting <see cref="OrgContext"/> directly. Not
/// sealed: a product can carry its own extra attributes on a subclass.
/// </summary>
public class OrgContext
{
    public required Guid OrgId { get; init; }
    public required string OrgSlug { get; init; }
    public required string DbConnectionString { get; init; }
    /// <summary>The tenant's lifecycle status (<c>TenantStatusConstants</c>).</summary>
    public required string Status { get; init; }
}
