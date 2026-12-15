namespace Foray.Core;

/// <summary>
/// Reusable memory for path searches. Stamps mark which entries belong to the current search, so nothing
/// has to be cleared between the hundred or so searches behind one request.
/// </summary>
internal sealed class Search(Graph graph)
{
    private readonly float[] _cost = new float[graph.NodeCount];
    private readonly float[] _length = new float[graph.NodeCount];
    private readonly int[] _via = new int[graph.NodeCount];
    private readonly int[] _seen = new int[graph.NodeCount];
    private readonly int[] _done = new int[graph.NodeCount];
    private readonly int[] _usedCell = new int[graph.CellCount];
    private readonly int[] _usedEdge = new int[graph.EdgeCount];
    private readonly PriorityQueue<int, float> _queue = new();
    private int _stamp, _usedStamp;

    private const float ReusePenalty = 5f;
    private const float NearbyPenalty = 2.5f;
    /// <summary>Edge costs never fall below this share of their length, which keeps A* exact.</summary>
    public const float CheapestFactor = 0.4f;

    public void ForgetUsed() => _usedStamp++;

    /// <summary>Make a path expensive to repeat, including along the other side of the same street.</summary>
    public void MarkUsed(List<int> path, float skipEnds = 120)
    {
        float total = path.Sum(e => graph.Length[e]), along = 0;
        foreach (int e in path)
        {
            _usedEdge[e] = _usedStamp;
            along += graph.Length[e];
            // Leave the ends clear, or every path would be penalized for starting where the last one stopped.
            if (along < skipEnds || total - along < skipEnds) continue;
            int cell = graph.Cell[e];
            for (int dy = -1; dy <= 1; dy++)
                for (int dx = -1; dx <= 1; dx++)
                {
                    int c = cell + dy * graph.CellColumns + dx;
                    if (c >= 0 && c < _usedCell.Length) _usedCell[c] = _usedStamp;
                }
        }
    }

    /// <summary>Cheapest paths from one node to everywhere within a walking distance.</summary>
    public List<int> Reach(int start, float[] cost, float maxLength)
    {
        Begin(start);
        var reached = new List<int>();
        while (_queue.TryDequeue(out int n, out _))
        {
            if (_done[n] == _stamp) continue;
            _done[n] = _stamp;
            reached.Add(n);
            Relax(n, cost, maxLength, -1, penalize: false);
        }
        return reached;
    }

    public float LengthTo(int node) => _length[node];

    /// <summary>The cheapest path between two nodes, avoiding ground already used. Null if out of range.</summary>
    public List<int>? Path(int start, int goal, float[] cost, float maxLength)
    {
        Begin(start);
        while (_queue.TryDequeue(out int n, out _))
        {
            if (n == goal) return Trace(start, goal);
            if (_done[n] == _stamp) continue;
            _done[n] = _stamp;
            Relax(n, cost, maxLength, goal, penalize: true);
        }
        return null;
    }

    public List<int> Trace(int start, int node)
    {
        var path = new List<int>();
        while (node != start)
        {
            int e = _via[node];
            path.Add(e);
            node = graph.Other(e, node);
        }
        path.Reverse();
        return path;
    }

    private void Begin(int start)
    {
        _stamp++;
        _queue.Clear();
        _cost[start] = _length[start] = 0;
        _via[start] = -1;
        _seen[start] = _stamp;
        _queue.Enqueue(start, 0);
    }

    private void Relax(int n, float[] cost, float maxLength, int goal, bool penalize)
    {
        for (int i = graph.First[n]; i < graph.First[n + 1]; i++)
        {
            int e = graph.Adjacent[i], m = graph.Other(e, n);
            if (_done[m] == _stamp) continue;
            float length = _length[n] + graph.Length[e];
            if (length > maxLength) continue;
            float step = cost[e];
            if (penalize)
            {
                if (_usedEdge[e] == _usedStamp) step *= ReusePenalty;
                else if (_usedCell[graph.Cell[e]] == _usedStamp) step *= NearbyPenalty;
            }
            float total = _cost[n] + step;
            if (_seen[m] == _stamp && total >= _cost[m]) continue;
            _seen[m] = _stamp;
            _cost[m] = total;
            _length[m] = length;
            _via[m] = e;
            _queue.Enqueue(m, goal < 0 ? total : total + CheapestFactor * graph.Distance(m, goal));
        }
    }
}
