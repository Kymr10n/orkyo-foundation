using Api.Models.Insights;
using Api.Services;
using Api.Services.Caching;
using Api.Services.Insights;
using Microsoft.Extensions.Caching.Memory;

namespace Orkyo.Foundation.Tests.Services;

/// <summary>
/// Unit tests for the short-TTL caching decorator over IInsightsService. The class owns one
/// <see cref="SingleFlightCache"/> that every decorator in it shares — that is what makes the
/// tenant-isolation test meaningful — and each test still uses a fresh, random OrgId.
/// </summary>
public class CachingInsightsServiceTests
{
    private sealed class CountingInsights(InsightsOverview overview) : IInsightsService
    {
        public int OverviewCalls;

        public Task<InsightsOverview> GetOverviewAsync(InsightsFilter filter, CancellationToken ct = default)
        {
            OverviewCalls++;
            return Task.FromResult(overview);
        }

        public Task<InsightsUtilization> GetUtilizationTrendAsync(InsightsFilter filter, CancellationToken ct = default)
            => throw new NotImplementedException();
        public Task<InsightsConflicts> GetConflictTrendAsync(InsightsFilter filter, CancellationToken ct = default)
            => throw new NotImplementedException();
        public Task<InsightsRequests> GetRequestTrendAsync(InsightsFilter filter, CancellationToken ct = default)
            => throw new NotImplementedException();
        public Task<InsightsBottlenecks> GetBottlenecksAsync(InsightsFilter filter, CancellationToken ct = default)
            => throw new NotImplementedException();
    }

    private sealed class GatedInsights(Func<Task<InsightsOverview>> gate) : IInsightsService
    {
        public int OverviewCalls;

        public Task<InsightsOverview> GetOverviewAsync(InsightsFilter filter, CancellationToken ct = default)
        {
            Interlocked.Increment(ref OverviewCalls);
            return gate();
        }

        public Task<InsightsUtilization> GetUtilizationTrendAsync(InsightsFilter filter, CancellationToken ct = default)
            => throw new NotImplementedException();
        public Task<InsightsConflicts> GetConflictTrendAsync(InsightsFilter filter, CancellationToken ct = default)
            => throw new NotImplementedException();
        public Task<InsightsRequests> GetRequestTrendAsync(InsightsFilter filter, CancellationToken ct = default)
            => throw new NotImplementedException();
        public Task<InsightsBottlenecks> GetBottlenecksAsync(InsightsFilter filter, CancellationToken ct = default)
            => throw new NotImplementedException();
    }

    private readonly AnalyticsCache _cache = new();

    private CachingInsightsService Wrap(IInsightsService inner, Guid orgId) =>
        new(inner, Org(orgId), _cache);

    private static OrgContext Org(Guid id) => new() { OrgId = id, OrgSlug = "t", DbConnectionString = "x", Status = "active" };

    private static InsightsFilter Filter(DateTime from) => new() { From = from, To = from.AddDays(1) };

    private static InsightsOverview MakeOverview() => new()
    {
        Period = new InsightsPeriod { From = DateTime.UnixEpoch, To = DateTime.UnixEpoch.AddDays(1) },
        Requests = new RequestCounts { Total = 0, Scheduled = 0, Unscheduled = 0, Completed = 0, Cancelled = 0 },
        Conflicts = new ConflictCounts
        {
            Total = 0,
            Overbooking = 0,
            CriteriaMismatch = 0,
            ResourceUnavailable = 0,
            SequenceViolation = 0,
            ScheduleOutsideAvailability = 0,
            MissingResource = 0,
        },
        Utilization = new UtilizationSummary { ByResourceType = [] },
        Metadata = new InsightsMetadata { CalculatedAt = DateTime.UtcNow, SourceMode = "live" },
    };

    [Fact]
    public async Task SecondCall_SameOrgAndFilter_ServedFromCache()
    {
        var overview = MakeOverview();
        var inner = new CountingInsights(overview);
        var sut = Wrap(inner, Guid.NewGuid());
        var filter = Filter(new DateTime(2031, 1, 1, 0, 0, 0, DateTimeKind.Utc));

        var first = await sut.GetOverviewAsync(filter);
        var second = await sut.GetOverviewAsync(filter);

        Assert.Same(overview, first);
        Assert.Same(first, second);
        Assert.Equal(1, inner.OverviewCalls); // computed once, second served from cache
    }

    [Fact]
    public async Task DifferentFilter_Recomputes()
    {
        var inner = new CountingInsights(MakeOverview());
        var sut = Wrap(inner, Guid.NewGuid());

        await sut.GetOverviewAsync(Filter(new DateTime(2032, 1, 1, 0, 0, 0, DateTimeKind.Utc)));
        await sut.GetOverviewAsync(Filter(new DateTime(2032, 2, 1, 0, 0, 0, DateTimeKind.Utc)));

        Assert.Equal(2, inner.OverviewCalls);
    }

    [Fact]
    public async Task DifferentOrg_DoesNotShareCacheEntry()
    {
        var innerA = new CountingInsights(MakeOverview());
        var innerB = new CountingInsights(MakeOverview());
        var filter = Filter(new DateTime(2033, 1, 1, 0, 0, 0, DateTimeKind.Utc));
        var sutA = Wrap(innerA, Guid.NewGuid());
        var sutB = Wrap(innerB, Guid.NewGuid());

        await sutA.GetOverviewAsync(filter);
        await sutA.GetOverviewAsync(filter);
        await sutB.GetOverviewAsync(filter);

        Assert.Equal(1, innerA.OverviewCalls);
        Assert.Equal(1, innerB.OverviewCalls); // B's call is a miss under its own org key, not A's cached value
    }

    [Fact]
    public async Task ConcurrentCalls_SameKey_ComputeOnce()
    {
        var overview = MakeOverview();
        var gate = new TaskCompletionSource<InsightsOverview>(TaskCreationOptions.RunContinuationsAsynchronously);
        var inner = new GatedInsights(() => gate.Task);
        var sut = Wrap(inner, Guid.NewGuid());
        var filter = Filter(new DateTime(2034, 1, 1, 0, 0, 0, DateTimeKind.Utc));

        // Both calls miss the cache while the computation is still pending; single-flight
        // coalescing must hand the second caller the first caller's in-flight task.
        var first = sut.GetOverviewAsync(filter);
        var second = sut.GetOverviewAsync(filter);
        gate.SetResult(overview);

        Assert.Same(overview, await first);
        Assert.Same(overview, await second);
        Assert.Equal(1, inner.OverviewCalls);
    }

    [Fact]
    public async Task FaultedComputation_IsNotCached_NextCallRecomputes()
    {
        var overview = MakeOverview();
        var calls = 0;
        var inner = new GatedInsights(() => Interlocked.Increment(ref calls) == 1
            ? Task.FromException<InsightsOverview>(new InvalidOperationException("boom"))
            : Task.FromResult(overview));
        var sut = Wrap(inner, Guid.NewGuid());
        var filter = Filter(new DateTime(2035, 1, 1, 0, 0, 0, DateTimeKind.Utc));

        await Assert.ThrowsAsync<InvalidOperationException>(() => sut.GetOverviewAsync(filter));

        Assert.Same(overview, await sut.GetOverviewAsync(filter)); // failure not cached, retried
        Assert.Equal(2, inner.OverviewCalls);
    }
}
