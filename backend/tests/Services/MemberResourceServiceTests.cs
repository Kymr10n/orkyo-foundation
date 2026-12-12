using Api.Repositories;
using Api.Services;
using Api.Services.Caching;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace Orkyo.Foundation.Tests.Services;

public class MemberResourceServiceTests
{
    [Fact]
    public async Task Unlink_IsBestEffort_AndStillForgetsTheSyncMark()
    {
        // The SaaS console removes members of tenants whose database may not be reachable; the
        // membership write is the operation, the resource is its shadow.
        var tenantId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var cache = new SingleFlightCache(new MemoryCache(new MemoryCacheOptions()));
        cache.Set(IdentityCacheKeys.Stub(userId, tenantId), true, TimeSpan.FromMinutes(5));
        var repository = new Mock<IMemberResourceRepository>();
        repository.Setup(r => r.UnlinkAsync(tenantId, userId, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("tenant database not provisioned"));
        var service = new MemberResourceService(
            repository.Object,
            new IdentityCacheEvictor(cache, NullLogger<IdentityCacheEvictor>.Instance),
            NullLogger<MemberResourceService>.Instance);

        var act = () => service.UnlinkAsync(tenantId, userId);

        await act.Should().NotThrowAsync();
        cache.TryGet<bool>(IdentityCacheKeys.Stub(userId, tenantId), out _).Should().BeFalse();
    }
}
