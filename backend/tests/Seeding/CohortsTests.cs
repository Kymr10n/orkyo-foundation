using Orkyo.Foundation.Seed.Factories;
using Orkyo.Foundation.Seed.Narrative;

namespace Orkyo.Foundation.Tests.Seeding;

/// <summary>
/// The cohort split is a pure partition of tenant-global rows, so it is checked without a database.
/// The one deliberate deviation from the plain slice: the member (the first seeded person) works at
/// the site the app opens on, which is the first site by name.
/// </summary>
public class CohortsTests
{
    private static readonly IReadOnlyList<Facility> Facilities = FacilityModel.All; // PMF, FWF, PPF

    private static List<PeopleFactories.SeededPerson> People(int count) =>
        Enumerable.Range(0, count).Select(i => new PeopleFactories.SeededPerson(Guid.NewGuid(), $"Person {i}")).ToList();

    private static IReadOnlyList<FacilityCohort> Build(IReadOnlyList<SpaceFactories.SeededSite> sites, IReadOnlyList<PeopleFactories.SeededPerson> people) =>
        Cohorts.Build(Facilities, sites, [], people, [], []);

    private static SpaceFactories.SeededSite Site(string name, string code) => new(Guid.NewGuid(), name, code);

    [Fact]
    public void Member_JoinsTheCohortOfTheFirstSiteByName()
    {
        // "Assembly & Test" sorts first but is the third facility; the member starts in slot 0.
        var sites = new[] { Site("Machining", "PMF"), Site("Fabrication", "FWF"), Site("Assembly & Test", "PPF") };
        var people = People(9);

        var cohorts = Build(sites, people);

        var assembly = cohorts.Single(c => c.Facility.SiteCode == "PPF");
        var machining = cohorts.Single(c => c.Facility.SiteCode == "PMF");
        Assert.Equal(people[0].ResourceId, assembly.People[0].ResourceId);
        // The person who held the slot takes the member's place; everyone else stays put.
        Assert.Equal(people[6].ResourceId, machining.People[0].ResourceId);
        Assert.Equal(people.Skip(1).Take(2).Select(p => p.ResourceId), machining.People.Skip(1).Select(p => p.ResourceId));
        Assert.Equal(people.Skip(7).Select(p => p.ResourceId), assembly.People.Skip(1).Select(p => p.ResourceId));
        Assert.Equal(people.Select(p => p.ResourceId).Order(), cohorts.SelectMany(c => c.People).Select(p => p.ResourceId).Order());
    }

    [Fact]
    public void Member_StaysWhenTheFirstSiteByNameIsTheFirstFacility()
    {
        var sites = new[] { Site("Alpha Machining", "PMF"), Site("Fabrication", "FWF"), Site("Zeta Assembly", "PPF") };
        var people = People(9);

        var cohorts = Build(sites, people);

        Assert.Equal(people.Select(p => p.ResourceId), cohorts.SelectMany(c => c.People).Select(p => p.ResourceId));
    }

    [Fact]
    public void Member_StaysWhenTheFirstSiteByNameHasNoFacility()
    {
        // A site without work (sorts before every facility site) must not move anyone.
        var sites = new[] { Site("Admin Office", "HQ"), Site("Machining", "PMF"), Site("Fabrication", "FWF"), Site("Assembly & Test", "PPF") };
        var people = People(9);

        var cohorts = Build(sites, people);

        Assert.Equal(people.Select(p => p.ResourceId), cohorts.SelectMany(c => c.People).Select(p => p.ResourceId));
    }

    [Fact]
    public void Member_StaysWhenTooFewPeopleReachTheSlot()
    {
        var sites = new[] { Site("Machining", "PMF"), Site("Fabrication", "FWF"), Site("Assembly & Test", "PPF") };
        var people = People(2); // per = 1, slot 2 does not exist

        var cohorts = Build(sites, people);

        Assert.Equal(people.Select(p => p.ResourceId), cohorts.SelectMany(c => c.People).Select(p => p.ResourceId));
    }
}
