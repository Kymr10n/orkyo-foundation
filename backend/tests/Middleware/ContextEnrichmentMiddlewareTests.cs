using System.Security.Claims;
using Api.Integrations.Keycloak;
using Api.Middleware;
using Api.Models;
using Api.Security;
using Api.Services;
using Api.Services.Caching;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging;

namespace Orkyo.Foundation.Tests.Middleware;

public class ContextEnrichmentMiddlewareTests
{
    private readonly Mock<ILogger<ContextEnrichmentMiddleware>> _mockLogger = new();
    private readonly Mock<IIdentityLinkService> _mockIdentityLinkService = new();
    private readonly Mock<ITenantUserService> _mockTenantUserService = new();
    private readonly Mock<IBreakGlassSessionStore> _mockBreakGlass = new();
    private readonly CurrentPrincipal _currentPrincipal = new();
    private readonly CurrentAuthorizationContext _currentAuthContext = new();
    private readonly SingleFlightCache _cache = NewCache();

    private static SingleFlightCache NewCache() => new(new MemoryCache(new MemoryCacheOptions()));

    public ContextEnrichmentMiddlewareTests()
    {
        // Default: no active break-glass session
        _mockBreakGlass.Setup(s => s.HasActiveSession(It.IsAny<Guid>(), It.IsAny<string>())).Returns(false);
    }

    private ContextEnrichmentMiddleware CreateMiddleware(RequestDelegate next) =>
        new(next, _mockLogger.Object, _cache);

    private static HttpContext CreateHttpContext(ClaimsPrincipal? user = null, OrgContext? tenantContext = null)
    {
        var context = new DefaultHttpContext();
        if (user != null) context.User = user;
        if (tenantContext != null) context.Items["OrgContext"] = tenantContext;
        return context;
    }

    private static ClaimsPrincipal CreateLegacyUser(Guid userId, string email = "test@example.com", string? name = "Test User")
    {
        var claims = new List<Claim> { new("user_id", userId.ToString()), new(ClaimTypes.Email, email) };
        if (name != null) claims.Add(new(ClaimTypes.Name, name));
        return new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuthType"));
    }

    private static ClaimsPrincipal CreateKeycloakUser(string subject, string? email = "kc@example.com", string? name = "KC User", bool isSiteAdmin = false)
    {
        var claims = new List<Claim> { new("sub", subject) };
        if (email != null) { claims.Add(new(ClaimTypes.Email, email)); claims.Add(new("email", email)); }
        if (name != null) { claims.Add(new(ClaimTypes.Name, name)); claims.Add(new("preferred_username", name)); }
        if (isSiteAdmin) claims.Add(new("realm_access", "{\"roles\":[\"user\",\"site-admin\"]}"));
        return new ClaimsPrincipal(new ClaimsIdentity(claims, "Bearer"));
    }

    private static OrgContext CreateTenantContext(Guid? tenantId = null, string slug = "test") =>
        new()
        {
            OrgId = tenantId ?? Guid.NewGuid(),
            OrgSlug = slug,
            DbConnectionString = $"Host=localhost;Database=tenant_{slug}",
            Status = "active"
        };

    private Task InvokeMiddleware(HttpContext context) =>
        CreateMiddleware(_ => Task.CompletedTask).InvokeAsync(
            context, _currentPrincipal, _currentAuthContext,
            _mockIdentityLinkService.Object, _mockTenantUserService.Object,
            _mockBreakGlass.Object);

    [Fact]
    public async Task AnonymousUser_SetsPrincipalToAnonymous()
    {
        await InvokeMiddleware(CreateHttpContext());
        _currentPrincipal.IsAuthenticated.Should().BeFalse();
        _currentPrincipal.UserId.Should().Be(Guid.Empty);
    }

    [Fact]
    public async Task AnonymousUserWithTenant_SetsNoPrincipalAndNoMembership()
    {
        var tenant = CreateTenantContext();
        await InvokeMiddleware(CreateHttpContext(tenantContext: tenant));
        _currentPrincipal.IsAuthenticated.Should().BeFalse();
        _currentAuthContext.IsMember.Should().BeFalse();
    }

    [Fact]
    public async Task LegacyUserNoTenant_SetsPrincipalOnly()
    {
        var userId = Guid.NewGuid();
        await InvokeMiddleware(CreateHttpContext(user: CreateLegacyUser(userId)));
        _currentPrincipal.IsAuthenticated.Should().BeTrue();
        _currentPrincipal.UserId.Should().Be(userId);
    }

    [Fact]
    public async Task LegacyUserWithTenant_ResolvesAuthorizationContext()
    {
        var userId = Guid.NewGuid();
        var tenant = CreateTenantContext();
        _mockIdentityLinkService.Setup(s => s.GetUserTenantRoleAsync(userId, tenant.OrgId)).ReturnsAsync(TenantRole.Admin);
        _mockTenantUserService.Setup(s => s.EnsureMemberAsync(It.IsAny<OrgContext>(), userId, "test@example.com", "Test User", It.IsAny<CancellationToken>())).ReturnsAsync(true);

        await InvokeMiddleware(CreateHttpContext(user: CreateLegacyUser(userId), tenantContext: tenant));

        _currentAuthContext.Role.Should().Be(TenantRole.Admin);
        _currentAuthContext.IsMember.Should().BeTrue();
        _mockTenantUserService.Verify(s => s.EnsureMemberAsync(It.IsAny<OrgContext>(), userId, "test@example.com", "Test User", It.IsAny<CancellationToken>()), Times.Once);
        _mockTenantUserService.Verify(s => s.CreateUserStubInTenantDatabaseAsync(It.IsAny<OrgContext>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task LegacyUserWithTenant_NonMember_DoesNotCreateStub()
    {
        var userId = Guid.NewGuid();
        var tenant = CreateTenantContext();
        _mockIdentityLinkService.Setup(s => s.GetUserTenantRoleAsync(userId, tenant.OrgId)).ReturnsAsync(TenantRole.None);

        await InvokeMiddleware(CreateHttpContext(user: CreateLegacyUser(userId), tenantContext: tenant));

        _currentAuthContext.IsMember.Should().BeFalse();
        _mockTenantUserService.Verify(s => s.EnsureMemberAsync(It.IsAny<OrgContext>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
        _mockTenantUserService.Verify(s => s.CreateUserStubInTenantDatabaseAsync(It.IsAny<OrgContext>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task LegacyUserInvalidUserId_ReturnsAnonymous()
    {
        var claims = new List<Claim> { new("user_id", "not-a-guid"), new(ClaimTypes.Email, "invalid@example.com") };
        var user = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuthType"));
        await InvokeMiddleware(CreateHttpContext(user: user));
        _currentPrincipal.IsAuthenticated.Should().BeFalse();
    }

    [Fact]
    public async Task KeycloakUserLinked_ResolvesFullPrincipal()
    {
        var subject = "kc-subject-123";
        var internalUserId = Guid.NewGuid();
        var linkedPrincipal = new PrincipalContext
        {
            UserId = internalUserId,
            Email = "linked@example.com",
            DisplayName = "Linked User",
            AuthProvider = AuthProvider.Keycloak,
            ExternalSubject = subject
        };
        _mockIdentityLinkService.Setup(s => s.FindByExternalIdentityAsync(AuthProvider.Keycloak, subject)).ReturnsAsync(linkedPrincipal);

        await InvokeMiddleware(CreateHttpContext(user: CreateKeycloakUser(subject)));

        _currentPrincipal.UserId.Should().Be(internalUserId);
    }

    [Fact]
    public async Task KeycloakUserNotLinked_ReturnsPartialPrincipal()
    {
        var subject = "kc-subject-unlinked";
        _mockIdentityLinkService.Setup(s => s.FindByExternalIdentityAsync(AuthProvider.Keycloak, subject)).ReturnsAsync((PrincipalContext?)null);

        await InvokeMiddleware(CreateHttpContext(user: CreateKeycloakUser(subject, email: "unlinked@example.com")));

        _currentPrincipal.UserId.Should().Be(Guid.Empty);
    }

    [Fact]
    public async Task SiteAdminWithActiveSession_GetsBreakGlassAdminAccess()
    {
        var subject = "kc-site-admin-123";
        var internalUserId = Guid.NewGuid();
        var tenant = CreateTenantContext();
        var linkedPrincipal = new PrincipalContext
        {
            UserId = internalUserId,
            Email = "siteadmin@example.com",
            DisplayName = "Site Admin",
            AuthProvider = AuthProvider.Keycloak,
            ExternalSubject = subject,
            IsSiteAdmin = true
        };
        _mockIdentityLinkService.Setup(s => s.FindByExternalIdentityAsync(AuthProvider.Keycloak, subject)).ReturnsAsync(linkedPrincipal);
        _mockBreakGlass.Setup(s => s.HasActiveSession(internalUserId, tenant.OrgSlug)).Returns(true);

        await InvokeMiddleware(CreateHttpContext(user: CreateKeycloakUser(subject, isSiteAdmin: true), tenantContext: tenant));

        _currentPrincipal.IsSiteAdmin.Should().BeTrue();
        _currentAuthContext.Role.Should().Be(TenantRole.Admin);
        _mockIdentityLinkService.Verify(s => s.GetUserTenantRoleAsync(It.IsAny<Guid>(), It.IsAny<Guid>()), Times.Never);
        // Auditing moved out of the per-request middleware into the break-glass endpoints
        // (break_glass.granted/.revoked) — the middleware no longer writes audit events.
    }

    [Fact]
    public async Task SiteAdminWithActiveSession_GetsTheStubOnly_NeverAMemberResource()
    {
        // A break-glass admin is not a person who works here: the FK stub, no member sync.
        var subject = "kc-site-admin-stub";
        var internalUserId = Guid.NewGuid();
        var tenant = CreateTenantContext();
        _mockIdentityLinkService.Setup(s => s.FindByExternalIdentityAsync(AuthProvider.Keycloak, subject)).ReturnsAsync(new PrincipalContext
        {
            UserId = internalUserId,
            Email = "siteadmin@example.com",
            AuthProvider = AuthProvider.Keycloak,
            ExternalSubject = subject,
            IsSiteAdmin = true
        });
        _mockBreakGlass.Setup(s => s.HasActiveSession(internalUserId, tenant.OrgSlug)).Returns(true);

        await InvokeMiddleware(CreateHttpContext(user: CreateKeycloakUser(subject, isSiteAdmin: true), tenantContext: tenant));

        _mockTenantUserService.Verify(s => s.CreateUserStubInTenantDatabaseAsync(
            It.IsAny<OrgContext>(), internalUserId, "siteadmin@example.com", It.IsAny<CancellationToken>()), Times.Once);
        _mockTenantUserService.Verify(s => s.EnsureMemberAsync(
            It.IsAny<OrgContext>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task AFailedMemberSync_IsNotCached_SoTheNextRequestRetries()
    {
        var userId = Guid.NewGuid();
        var tenant = CreateTenantContext();
        _mockIdentityLinkService.Setup(s => s.GetUserTenantRoleAsync(userId, tenant.OrgId)).ReturnsAsync(TenantRole.Editor);
        _mockTenantUserService.SetupSequence(s => s.EnsureMemberAsync(It.IsAny<OrgContext>(), userId, It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(false)
            .ReturnsAsync(true)
            .ReturnsAsync(true);

        await InvokeMiddleware(CreateHttpContext(user: CreateLegacyUser(userId), tenantContext: tenant));
        await InvokeMiddleware(CreateHttpContext(user: CreateLegacyUser(userId), tenantContext: tenant));
        await InvokeMiddleware(CreateHttpContext(user: CreateLegacyUser(userId), tenantContext: tenant));

        // Failure, success, then cached: two calls, not three.
        _mockTenantUserService.Verify(s => s.EnsureMemberAsync(
            It.IsAny<OrgContext>(), userId, It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Exactly(2));
    }

    [Fact]
    public async Task SiteAdminWithoutSession_NotMember_GetsNoTenantAccess()
    {
        var subject = "kc-site-admin-no-session";
        var internalUserId = Guid.NewGuid();
        var tenant = CreateTenantContext();
        var linkedPrincipal = new PrincipalContext
        {
            UserId = internalUserId,
            Email = "siteadmin@example.com",
            AuthProvider = AuthProvider.Keycloak,
            ExternalSubject = subject,
            IsSiteAdmin = true
        };
        _mockIdentityLinkService.Setup(s => s.FindByExternalIdentityAsync(AuthProvider.Keycloak, subject)).ReturnsAsync(linkedPrincipal);

        await InvokeMiddleware(CreateHttpContext(user: CreateKeycloakUser(subject, isSiteAdmin: true), tenantContext: tenant));

        _currentAuthContext.Role.Should().Be(TenantRole.None);
        _currentAuthContext.IsMember.Should().BeFalse();
    }

    [Fact]
    public async Task AFreshCache_AllowsSubsequentDbQueries()
    {
        var subject = $"kc-clear-{Guid.NewGuid()}";
        var userId = Guid.NewGuid();
        var principal = new PrincipalContext
        {
            UserId = userId,
            Email = "kc@example.com",
            AuthProvider = AuthProvider.Keycloak,
            ExternalSubject = subject
        };
        _mockIdentityLinkService.Setup(s => s.FindByExternalIdentityAsync(AuthProvider.Keycloak, subject)).ReturnsAsync(principal);

        var tenant = CreateTenantContext();
        var user = CreateKeycloakUser(subject);
        var middleware = new ContextEnrichmentMiddleware(_ => Task.CompletedTask, _mockLogger.Object, _cache);

        await middleware.InvokeAsync(CreateHttpContext(user, tenant), new CurrentPrincipal(), new CurrentAuthorizationContext(),
            _mockIdentityLinkService.Object, _mockTenantUserService.Object, _mockBreakGlass.Object);

        // The cache is no longer static, so "cleared" is a second middleware over a fresh cache —
        // what a host that resets its IMemoryCache between tests gives the pipeline.
        var afterReset = new ContextEnrichmentMiddleware(_ => Task.CompletedTask, _mockLogger.Object, NewCache());

        await afterReset.InvokeAsync(CreateHttpContext(user, tenant), new CurrentPrincipal(), new CurrentAuthorizationContext(),
            _mockIdentityLinkService.Object, _mockTenantUserService.Object, _mockBreakGlass.Object);

        _mockIdentityLinkService.Verify(s => s.FindByExternalIdentityAsync(AuthProvider.Keycloak, subject), Times.Exactly(2));
    }

    [Fact]
    public async Task KeycloakUserLinked_OnACacheHit_TakesIsSiteAdminFromTheLiveToken()
    {
        // The cache holds the DB-sourced principal; the role must come from each request's token,
        // or a revoked site-admin keeps the flag for the cache TTL — and a promoted one waits for it.
        var subject = "kc-subject-cached";
        _mockIdentityLinkService.Setup(s => s.FindByExternalIdentityAsync(AuthProvider.Keycloak, subject))
            .ReturnsAsync(new PrincipalContext
            {
                UserId = Guid.NewGuid(),
                Email = "cached@example.com",
                DisplayName = "Cached User",
                AuthProvider = AuthProvider.Keycloak,
                ExternalSubject = subject
            });

        await InvokeMiddleware(CreateHttpContext(user: CreateKeycloakUser(subject, isSiteAdmin: false)));
        _currentPrincipal.IsSiteAdmin.Should().BeFalse();

        var second = new CurrentPrincipal();
        await CreateMiddleware(_ => Task.CompletedTask).InvokeAsync(
            CreateHttpContext(user: CreateKeycloakUser(subject, isSiteAdmin: true)),
            second, new CurrentAuthorizationContext(),
            _mockIdentityLinkService.Object, _mockTenantUserService.Object, _mockBreakGlass.Object);

        second.IsSiteAdmin.Should().BeTrue();
        _mockIdentityLinkService.Verify(s => s.FindByExternalIdentityAsync(AuthProvider.Keycloak, subject), Times.Once,
            "the second request is a cache hit");
    }

    [Fact]
    public async Task KeycloakUserNotLinked_OnATenantRequest_GetsNoRoleAndNoStub()
    {
        var subject = "kc-subject-unlinked-tenant";
        var tenant = CreateTenantContext();
        _mockIdentityLinkService.Setup(s => s.FindByExternalIdentityAsync(AuthProvider.Keycloak, subject))
            .ReturnsAsync((PrincipalContext?)null);

        await InvokeMiddleware(CreateHttpContext(user: CreateKeycloakUser(subject), tenantContext: tenant));

        _currentPrincipal.UserId.Should().Be(Guid.Empty);
        _currentAuthContext.IsMember.Should().BeFalse();
        _mockTenantUserService.Verify(
            s => s.EnsureMemberAsync(It.IsAny<OrgContext>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }
}
