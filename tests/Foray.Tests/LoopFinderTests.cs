using System.Xml.Linq;
using Foray.Core;

namespace Foray.Tests;

public class LoopFinderTests
{
    private const int Middle = 10 * 21 + 10;  // the center of a 21 x 21 grid
    private static double X(int node) => node % 21 * 200 - 2000;

    [Theory]
    [InlineData(3000)]
    [InlineData(5000)]
    [InlineData(7000)]
    public void Loops_are_connected_closed_and_close_to_the_requested_length(double target)
    {
        var graph = TestMap.Grid(21, 200);
        var routes = new LoopFinder(graph).Find(Middle, target, Mode.Scenic).Routes;
        Assert.NotEmpty(routes);
        foreach (var route in routes)
        {
            Assert.True(route.IsLoop);
            Assert.Equal(Middle, route.Nodes[0]);
            Assert.Equal(Middle, route.Nodes[^1]);
            for (int i = 0; i < route.Edges.Count; i++)
                Assert.Equal(route.Nodes[i + 1], graph.Other(route.Edges[i], route.Nodes[i]));
            Assert.Equal(route.Edges.Sum(e => graph.Length[e]), route.Length, 1);
            Assert.InRange(route.Length, target * 0.9, target * 1.1);
            Assert.InRange(route.Repeated, 0, LoopFinder.MaxRepeat);
        }
    }

    [Fact]
    public void Routes_head_for_good_habitat()
    {
        var graph = TestMap.Grid(21, 200, mushrooms: (x, _) => x > 2400 ? 1 : 0);  // woods lie to the east
        var best = new LoopFinder(graph).Find(Middle, 5000, Mode.Mushrooms).Routes[0];
        Assert.True(best.Nodes.Average(X) > 200, $"average x was {best.Nodes.Average(X)}");
    }

    [Fact]
    public void Streets_without_sidewalks_are_avoided_when_there_is_a_choice()
    {
        var graph = TestMap.Grid(21, 200, kind: (x, _) => x < 2000 ? WayKind.BareStreet : WayKind.Trail);
        var best = new LoopFinder(graph).Find(Middle, 4000, Mode.Scenic).Routes[0];
        Assert.True(best.Bare / best.Length < 0.15, $"{best.Bare:0} m without a sidewalk");
    }

    [Fact]
    public void A_single_path_gives_an_honest_out_and_back()
    {
        var nodes = Enumerable.Range(0, 40).Select(i => (i * 100.0, 0.0)).ToArray();
        var graph = TestMap.Build(nodes, [.. Enumerable.Range(0, 39).Select(i => (i, i + 1))]);
        var route = Assert.Single(new LoopFinder(graph).Find(0, 3000, Mode.Scenic).Routes);
        Assert.False(route.IsLoop);
        Assert.InRange(route.Length, 2700, 3300);
    }

    [Fact]
    public void A_network_that_is_too_small_gives_nothing()
    {
        var graph = TestMap.Grid(3, 50);
        Assert.Empty(new LoopFinder(graph).Find(0, 5000, Mode.Scenic).Routes);
    }

    [Fact]
    public void The_same_request_gives_the_same_answer()
    {
        var finder = new LoopFinder(TestMap.Grid(21, 200, mushrooms: (x, y) => (float)((x + y) % 700 / 700))) { Budget = TimeSpan.FromMinutes(1) };
        var first = finder.Find(Middle, 5000, Mode.Mushrooms).Routes[0];
        finder.Find(Middle + 3, 6000, Mode.Scenic);  // another search in between must not leave traces
        Assert.Equal(first.Edges, finder.Find(Middle, 5000, Mode.Mushrooms).Routes[0].Edges);
    }

    [Fact]
    public void Dead_end_stubs_are_trimmed() =>
        Assert.Equal([1, 2, 5], LoopFinder.TrimSpurs([1, 2, 3, 4, 4, 3, 5]));

    [Fact]
    public void Snapping_respects_its_reach()
    {
        var graph = TestMap.Grid(3, 100);
        Assert.Equal(0, graph.Nearest(TestMap.At(-30, 0), 400)!.Value.Node);
        Assert.Null(graph.Nearest(TestMap.At(-1000, 0), 400));
    }

    [Fact]
    public void Descriptions_and_gpx_match_the_route()
    {
        var graph = TestMap.Grid(21, 200, mushrooms: (x, _) => x > 2400 ? 1 : 0);
        var route = new LoopFinder(graph).Find(Middle, 5000, Mode.Mushrooms).Routes[0];
        var told = new Describer(graph, TestMap.NoPlaces).Describe(route, Mode.Mushrooms);

        Assert.NotEmpty(told.Spots);
        Assert.InRange(told.HabitatLength, 1, told.Length);
        Assert.Equal(1, told.TrailShare + told.SidewalkShare + told.StreetShare + told.BareLength / told.Length, 3);
        Assert.Equal(told.Length, told.Legs.Sum(l => l.Length), 0);
        Assert.Equal(told.Line[0], told.Line[^1]);

        var gpx = XDocument.Parse(Gpx.Write("Test <loop> & more", told));
        XNamespace ns = "http://www.topografix.com/GPX/1/1";
        Assert.Equal(told.Line.Count, gpx.Descendants(ns + "trkpt").Count());
        Assert.Equal(told.Spots.Count, gpx.Descendants(ns + "wpt").Count());
    }

    [Fact]
    public void Chosen_points_are_visited_in_the_shortest_order()
    {
        var graph = TestMap.Grid(21, 200);
        int east = Middle + 3, north = Middle + 21 * 3;
        var route = new LoopFinder(graph).Find(Middle, 3000, Mode.Scenic, wishes: Wishes.None with { Through = [north, east] }).Routes[0];
        Assert.Contains(east, route.Nodes);
        Assert.Contains(north, route.Nodes);
        Assert.Equal(Middle, route.Nodes[^1]);
    }

    [Fact]
    public void A_long_path_through_the_middle_of_an_avoided_area_is_avoided_too()
    {
        var graph = TestMap.Grid(7, 800);  // each block is longer than the area is wide
        int start = 3 * 7 + 3;
        var wishes = Wishes.None with { Avoid = [(TestMap.At(graph.X[start] + 250, graph.Y[start]), 100)] };
        var best = new LoopFinder(graph).Find(start, 6400, Mode.Scenic, wishes: wishes).Routes[0];
        Assert.DoesNotContain(start + 1, new[] { best.Nodes[1], best.Nodes[^2] });
    }
}
