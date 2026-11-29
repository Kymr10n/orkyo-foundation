using Api.Middleware;
using Api.Services;
using Microsoft.AspNetCore.Http;

namespace Orkyo.Foundation.Tests.Middleware;

public class SkipTenantResolutionAttributeTests
{
    [Fact]
    public void SkipTenantResolutionAttribute_ImplementsInterface()
    {
        var attr = new SkipTenantResolutionAttribute();
        attr.Should().BeAssignableTo<ISkipTenantResolution>();
    }

    [Fact]
    public void SkipTenantResolutionAttribute_IsAttribute()
    {
        var attr = new SkipTenantResolutionAttribute();
        attr.Should().BeAssignableTo<Attribute>();
    }

    [Fact]
    public void SkipTenantResolutionAttribute_AllowsMultiple_IsConsistentWithDeclaration()
    {
        var usage = typeof(SkipTenantResolutionAttribute)
            .GetCustomAttributes(typeof(AttributeUsageAttribute), inherit: false)
            .Cast<AttributeUsageAttribute>()
            .Single();

        usage.AllowMultiple.Should().BeFalse();
    }

    [Fact]
    public void SkipTenantResolutionAttribute_ValidTargets_IncludeClassAndMethod()
    {
        var usage = typeof(SkipTenantResolutionAttribute)
            .GetCustomAttributes(typeof(AttributeUsageAttribute), inherit: false)
            .Cast<AttributeUsageAttribute>()
            .Single();

        usage.ValidOn.Should().HaveFlag(AttributeTargets.Class);
        usage.ValidOn.Should().HaveFlag(AttributeTargets.Method);
    }
}

public class TenantContextAccessExtensionsTests
{
    // ── GetOrgContext ──────────────────────────────────────────────────────

    [Fact]
    public void GetOrgContext_WhenSet_ReturnsOrgContext()
    {
        var ctx = new DefaultHttpContext();
        var orgContext = new OrgContext
        {
            OrgId = Guid.NewGuid(),
            OrgSlug = "acme",
            DbConnectionString = "Host=localhost;Database=acme_org",
            Status = "active",
        };
        ctx.Items["OrgContext"] = orgContext;

        var result = ctx.GetOrgContext();

        result.Should().BeSameAs(orgContext);
    }

    [Fact]
    public void GetOrgContext_WhenNotSet_ThrowsInvalidOperation()
    {
        var ctx = new DefaultHttpContext();

        var act = () => ctx.GetOrgContext();

        act.Should().Throw<InvalidOperationException>()
           .WithMessage("Org context not available");
    }
}
