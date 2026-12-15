// Plans loops from random places on the real Omaha network and reports how well they came out.
//   dotnet run -c Release --project tests/Foray.Bench [data folder] [number of starts]
using Foray.Core;

string data = args.ElementAtOrDefault(0) ?? "data";
int starts = int.Parse(args.ElementAtOrDefault(1) ?? "200");
var graph = Graph.Load(Path.Combine(data, "graph.bin"));
var describer = new Describer(graph, Places.Load(Path.Combine(data, "places.json")));
var finder = new LoopFinder(graph);
var random = new Random(7);
finder.Find(0, 5000, Mode.Scenic);  // warm up

var from = Enumerable.Range(0, starts).Select(_ => random.Next(graph.NodeCount)).ToArray();
int problems = 0, total = 0, totalLoops = 0;
var allTimes = new List<double>();
Console.WriteLine("mode       miles  loop  back  none  off-target  repeat  no-sidewalk  trail  median ms  95% ms");
foreach (var mode in Enum.GetValues<Mode>())
    foreach (double miles in new[] { 2.0, 4.0, 8.0 })
    {
        double target = miles * 1609.344;
        var best = new List<Route>();
        var times = new List<double>();
        int loops = 0, back = 0, none = 0;
        double trail = 0;
        foreach (int start in from)
        {
            var result = finder.Find(start, target, mode);
            times.Add(result.Took.TotalMilliseconds);
            if (result.Routes.Count == 0) { none++; continue; }
            foreach (var route in result.Routes)
            {
                var told = describer.Describe(route, mode);
                bool valid = route.Nodes[0] == start && route.Nodes[^1] == start
                    && Math.Abs(route.Length - target) <= target * LoopFinder.Tolerance + 1
                    && Enumerable.Range(0, route.Edges.Count).All(i => graph.Other(route.Edges[i], route.Nodes[i]) == route.Nodes[i + 1])
                    && told.Line.Count > 1;
                if (!valid) problems++;
            }
            var top = result.Routes[0];
            if (top.IsLoop) loops++; else back++;
            trail += describer.Describe(top, mode).TrailShare;
            best.Add(top);
        }
        double Median(IEnumerable<double> v) { var s = v.Order().ToArray(); return s.Length == 0 ? 0 : s[s.Length / 2]; }
        var loopsOnly = best.Where(r => r.IsLoop).ToList();
        times.Sort();
        Console.WriteLine($"{mode,-10} {miles,5} {loops,5} {back,5} {none,5} {Median(loopsOnly.Select(r => Math.Abs(r.Length / target - 1))),11:P1} {Median(loopsOnly.Select(r => r.Repeated)),7:P0} {Median(loopsOnly.Select(r => r.Bare / r.Length)),12:P0} {trail / best.Count,6:P0} {times[times.Count / 2],10:0} {times[(int)(times.Count * .95)],7:0}");
        total += starts; totalLoops += loops; allTimes.AddRange(times);
    }
allTimes.Sort();
Console.WriteLine($"\n{totalLoops} of {total} requests gave a true loop ({(double)totalLoops / total:P1}); {problems} invalid routes; median {allTimes[allTimes.Count / 2]:0} ms, 95th percentile {allTimes[(int)(allTimes.Count * .95)]:0} ms");
return problems == 0 ? 0 : 1;
