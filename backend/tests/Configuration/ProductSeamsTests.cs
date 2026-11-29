using Api.Configuration;
using Api.Services;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Orkyo.Foundation.Tests.Configuration;

public class ProductSeamsTests
{
    private static ServiceCollection AllSeams()
    {
        var services = new ServiceCollection();
        services.AddSingleton(Mock.Of<IDbConnectionFactory>());
        services.AddSingleton(Mock.Of<IOrgDbConnectionFactory>());
        services.AddScoped(_ => new OrgContext { OrgId = Guid.NewGuid(), OrgSlug = "t", DbConnectionString = "Host=x", Status = "active" });
        services.AddSingleton(_ => (DeploymentConfig)System.Runtime.CompilerServices.RuntimeHelpers.GetUninitializedObject(typeof(DeploymentConfig)));
        services.AddSingleton(Mock.Of<ITenantResolver>());
        return services;
    }

    [Fact]
    public void Require_WithEverySeamRegistered_DoesNotThrow()
    {
        using var provider = AllSeams().BuildServiceProvider();

        var act = () => ProductSeams.Require(provider);

        act.Should().NotThrow();
    }

    [Theory]
    [InlineData(typeof(IDbConnectionFactory))]
    [InlineData(typeof(IOrgDbConnectionFactory))]
    [InlineData(typeof(OrgContext))]
    [InlineData(typeof(DeploymentConfig))]
    [InlineData(typeof(ITenantResolver))]
    public void Require_WithOneSeamMissing_NamesIt(Type missing)
    {
        var services = AllSeams();
        services.RemoveAll(missing);
        using var provider = services.BuildServiceProvider();

        var act = () => ProductSeams.Require(provider);

        act.Should().Throw<InvalidOperationException>()
            .WithMessage($"*{missing.Name}*")
            .WithMessage("*before MapFoundationEndpoints()*");
    }
}
