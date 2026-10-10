using CSMath;

namespace ZelosDrawing.Cad;

public static class LinePatterns
{
    // Apply dash spacing before the block transform, retaining nonuniform scale.
    public static IEnumerable<XYZ[]> Strokes(XYZ[] vertices, bool closed, double[] pattern)
    {
        var points = closed ? vertices.Concat(vertices.Take(1)).ToArray() : vertices;
        var index = 0;
        var remaining = Math.Max(Math.Abs(pattern[0]), .01);
        var budget = 0;
        for (var i=1; i<points.Length; i++)
        {
            var a = points[i-1]; var b = points[i];
            var dx = b.X-a.X; var dy = b.Y-a.Y;
            var length = Math.Sqrt(dx*dx+dy*dy);
            var offset = 0.0;
            while (offset < length-1e-10)
            {
                if (++budget > 500_000) throw new InvalidDataException("CAD linetype budget exceeded");
                var step = Math.Min(remaining, length-offset);
                if (pattern[index] >= 0)
                    yield return [new XYZ(a.X+dx*offset/length,a.Y+dy*offset/length,0),
                                  new XYZ(a.X+dx*(offset+step)/length,a.Y+dy*(offset+step)/length,0)];
                offset += step; remaining -= step;
                if (remaining <= 1e-10)
                {
                    index = (index+1)%pattern.Length;
                    remaining = Math.Max(Math.Abs(pattern[index]), .01);
                }
            }
        }
    }
}
