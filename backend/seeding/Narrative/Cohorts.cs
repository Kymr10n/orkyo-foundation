using Orkyo.Foundation.Seed.Factories;
using Orkyo.Foundation.Seed.Floorplans;

namespace Orkyo.Foundation.Seed.Narrative;

/// <summary>
/// A facility's working set: its site, the people working there (a slice of the global people),
/// its tools, its machines, and its rooms-as-spaces keyed by room code. People and tools are
/// tenant-global rows; this in-memory partition is what makes the demo's work facility-coherent.
/// Machines are already site-bound (they are bolted to a floor), but are partitioned here too so
/// the narrative reaches them the same way it reaches tools.
/// </summary>
public sealed record FacilityCohort(
    Facility Facility,
    Guid SiteId,
    IReadOnlyList<PeopleFactories.SeededPerson> People,
    IReadOnlyList<ToolFactory.SeededTool> Tools,
    IReadOnlyList<MachineFactory.SeededMachine> Machines,
    IReadOnlyDictionary<string, SpaceFactories.SeededSpace> SpaceByRoomCode);

public static class Cohorts
{
    public static IReadOnlyList<FacilityCohort> Build(
        IReadOnlyList<Facility> facilities,
        IReadOnlyList<SpaceFactories.SeededSite> sites,
        IReadOnlyList<SpaceFactories.SeededSpace> spaces,
        IReadOnlyList<PeopleFactories.SeededPerson> people,
        IReadOnlyList<ToolFactory.SeededTool> tools,
        IReadOnlyList<MachineFactory.SeededMachine> machines)
    {
        var floorplans = FloorplanCatalog.ForProfile("manufacturing");
        var per = Math.Max(1, people.Count / facilities.Count);
        var roster = PlaceMemberAtOpeningSite(facilities, sites, people, per);
        var cohorts = new List<FacilityCohort>(facilities.Count);

        for (var i = 0; i < facilities.Count; i++)
        {
            var f = facilities[i];
            var site = sites.First(s => s.Code == f.SiteCode);
            var floorplan = floorplans.First(fp => fp.Code == f.SiteCode);

            // room code → seeded space (match by room name within the site; FloorplanFactory names
            // the space resource after the room).
            var spaceByRoom = new Dictionary<string, SpaceFactories.SeededSpace>();
            foreach (var room in floorplan.Rooms)
            {
                var space = spaces.FirstOrDefault(sp => sp.SiteId == site.Id && sp.Name == room.Name);
                if (space is not null) spaceByRoom[room.Code] = space;
            }

            var start = i * per;
            var count = i == facilities.Count - 1 ? people.Count - start : per;
            var cohortPeople = roster.Skip(start).Take(Math.Max(0, count)).ToList();
            var cohortTools = tools.Where(t => t.SiteCode == f.SiteCode).ToList();
            var cohortMachines = machines.Where(m => m.SiteCode == f.SiteCode).ToList();

            cohorts.Add(new FacilityCohort(f, site.Id, cohortPeople, cohortTools, cohortMachines, spaceByRoom));
        }
        return cohorts;
    }

    /// <summary>
    /// The first seeded person is the member (<see cref="SeedOptions.MemberEmail"/>). The app opens
    /// on the first site by name when no site is stored, so that person joins the cohort of that
    /// site: the Calendar's "My tasks" toggle then changes the view a demo visitor lands on, not a
    /// site they have to find first. The person who held that slot takes the member's place in the
    /// first cohort; nobody else moves, so the position-based personas stay as they were.
    /// </summary>
    private static IReadOnlyList<PeopleFactories.SeededPerson> PlaceMemberAtOpeningSite(
        IReadOnlyList<Facility> facilities,
        IReadOnlyList<SpaceFactories.SeededSite> sites,
        IReadOnlyList<PeopleFactories.SeededPerson> people,
        int per)
    {
        var openingSite = sites.OrderBy(s => s.Name, StringComparer.OrdinalIgnoreCase).First();
        var target = facilities.ToList().FindIndex(f => f.SiteCode == openingSite.Code);
        var slot = target * per;
        // No facility at the opening site, the member is there already, or too few people to
        // reach the slot: the roster stands.
        if (target <= 0 || slot >= people.Count) return people;

        var roster = people.ToList();
        (roster[0], roster[slot]) = (roster[slot], roster[0]);
        return roster;
    }
}
