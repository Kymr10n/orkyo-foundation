using Api.Configuration;
using Api.Constants;
using Api.Helpers;
using Api.Repositories;
using Api.Services;
using Api.Services.Caching;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace Orkyo.Foundation.Tests.Configuration;

/// <summary>
/// The one OrgContext registration both products call. It reads what the tenant middleware
/// stored on the request and refuses, with a typed exception, to hand out a tenant-scoped
/// context where no tenant was resolved — the sentinel with an empty connection string that
/// the SaaS Program.cs used to return is what this replaces.
/// </summary>
public sealed class OrgContextServiceExtensionsTests
{
    private static readonly OrgContext Tenant = new()
    {
        OrgId = Guid.Parse("00000000-0000-0000-0000-00000000aaaa"),
        OrgSlug = "acme",
        DbConnectionString = "Host=localhost;Database=acme",
        Status = "active",
    };

    private static (IServiceProvider Services, DefaultHttpContext Http) Build(bool withHttpContext = true)
    {
        var http = new DefaultHttpContext();
        var accessor = new HttpContextAccessor { HttpContext = withHttpContext ? http : null };

        var services = new ServiceCollection();
        services.AddSingleton<IHttpContextAccessor>(accessor);
        services.AddOrgContextFromHttpContext();
        return (services.BuildServiceProvider(), http);
    }

    [Fact]
    public void ResolvesTheOrgContext_FromTheOrgContextItem()
    {
        var (services, http) = Build();
        http.Items[HttpContextItemKeys.OrgContext] = Tenant;

        using var scope = services.CreateScope();

        scope.ServiceProvider.GetRequiredService<OrgContext>().Should().BeSameAs(Tenant);
    }

    [Fact]
    public void TheAccessorIsNull_AndOrgContextThrows_WhenNoTenantWasResolved()
    {
        var (services, _) = Build();

        using var scope = services.CreateScope();
        scope.ServiceProvider.GetRequiredService<IOrgContextAccessor>().Current.Should().BeNull(
            "a site-admin or skip-tenant request has no tenant, and services that serve both scopes branch on null");

        var act = () => scope.ServiceProvider.GetRequiredService<OrgContext>();

        act.Should().Throw<TenantContextUnavailableException>(
            "a tenant-only service must fail typed here, never open a connection with an empty string");
    }

    [Fact]
    public void TenantSettingsService_Constructs_WhenNoTenantWasResolved()
    {
        // Every request with no tenant (/health, site admin) builds this service through
        // ContextEnrichmentMiddleware → IIdentityLinkService → IEmailService. A tenant-only
        // constructor dependency anywhere below it fails those requests with a 500.
        var (services, _) = BuildWithTenantSettings();

        using var scope = services.CreateScope();
        var act = () => scope.ServiceProvider.GetRequiredService<ITenantSettingsService>();

        act.Should().NotThrow();
    }

    [Fact]
    public async Task TenantSettingsRepository_ThrowsTyped_OnATenantQueryWithNoTenant()
    {
        var (services, _) = BuildWithTenantSettings();

        using var scope = services.CreateScope();
        var repo = scope.ServiceProvider.GetRequiredService<ITenantSettingsRepository>();

        await repo.Invoking(r => r.GetAllAsync()).Should().ThrowAsync<TenantContextUnavailableException>();
    }

    private static (IServiceProvider Services, DefaultHttpContext Http) BuildWithTenantSettings()
    {
        var http = new DefaultHttpContext();
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IHttpContextAccessor>(new HttpContextAccessor { HttpContext = http });
        services.AddOrgContextFromHttpContext();
        services.AddSingleton(Mock.Of<IOrgDbConnectionFactory>());
        services.AddSingleton(Mock.Of<ISiteSettingsRepository>());
        services.AddMemoryCache();
        services.AddSingleton<SingleFlightCache>();
        services.AddScoped<ITenantSettingsRepository, TenantSettingsRepository>();
        services.AddScoped<ITenantSettingsService, TenantSettingsService>();
        return (services.BuildServiceProvider(), http);
    }

    [Fact]
    public void OutsideAnHttpRequest_TheAccessorReadsTheScopesTenant()
    {
        // A BackgroundDispatcher scope has no HttpContext; it carries the request's tenant over
        // on OrgContextHolder, so a tenant-branded mail sent from it keeps the branding.
        var (services, _) = Build(withHttpContext: false);

        using var scope = services.CreateScope();
        scope.ServiceProvider.GetRequiredService<OrgContextHolder>().Set(Tenant);

        scope.ServiceProvider.GetRequiredService<IOrgContextAccessor>().Current.Should().BeSameAs(Tenant);
    }

    [Fact]
    public void TheAccessorIsNull_OutsideAnHttpRequest()
    {
        var (services, _) = Build(withHttpContext: false);

        using var scope = services.CreateScope();

        scope.ServiceProvider.GetRequiredService<IOrgContextAccessor>().Current.Should().BeNull();
    }

    [Fact]
    public async Task TheExceptionMapsToA500_WithAStableCode()
    {
        // The JSON result resolves its serializer options from the request services.
        var ctx = new DefaultHttpContext
        {
            RequestServices = new ServiceCollection().AddLogging().BuildServiceProvider(),
            Response = { Body = new MemoryStream() },
        };

        var handled = await new AppExceptionHandler().TryHandleAsync(ctx, new TenantContextUnavailableException(), default);

        handled.Should().BeTrue();
        ctx.Response.StatusCode.Should().Be(StatusCodes.Status500InternalServerError);
        ctx.Response.Body.Position = 0;
        var body = await System.Text.Json.JsonDocument.ParseAsync(ctx.Response.Body);
        body.RootElement.GetProperty("code").GetString().Should().Be(TenantContextUnavailableException.Code);
    }
}
