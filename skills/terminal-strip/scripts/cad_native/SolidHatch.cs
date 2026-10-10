using ACadSharp.Entities;
using CSMath;

namespace ZelosDrawing.Cad;

// Tessellate complete solid boundaries only. Unknown edges retain the old warning path.
internal static class SolidHatch
{
    public static double[][][]? Contours(Hatch hatch, Affine matrix)
    {
        if (!hatch.IsSolid || (int)hatch.Style != 0 || hatch.Paths.Count == 0) return null;
        var loops = new List<double[][]>(); var count = 0;
        foreach (var boundary in hatch.Paths) {
            var points = new List<XYZ>();
            foreach (var edge in boundary.Edges) {
                XYZ[] vertices;
                switch (edge) {
                    case Hatch.BoundaryPath.Line line:
                        vertices = [new XYZ(line.Start.X,line.Start.Y,0),new XYZ(line.End.X,line.End.Y,0)]; break;
                    case Hatch.BoundaryPath.Polyline poly when poly.IsClosed:
                        var bulges = poly.Bulges.ToArray();
                        vertices = SceneConverter.Polyline(poly.Vertices.Select((v,i) =>
                            (new XYZ(v.X,v.Y,0), i < bulges.Length ? bulges[i] : 0)).ToList(),true).ToArray();
                        if (vertices.Length > 0) vertices = [..vertices,vertices[0]];
                        break;
                    case Hatch.BoundaryPath.Arc arc:
                        var sweep = arc.CounterClockWise ? arc.EndAngle-arc.StartAngle : arc.StartAngle-arc.EndAngle;
                        while (sweep <= 1e-10) sweep += Math.Tau;
                        if (!arc.CounterClockWise) sweep = -sweep;
                        vertices = SceneConverter.Curve(new XYZ(arc.Center.X,arc.Center.Y,0),arc.Radius,arc.Radius,0,arc.StartAngle,sweep).ToArray(); break;
                    case Hatch.BoundaryPath.Spline spline:
                        var sampled=SplineBoundary.Sample(spline);if(sampled==null)return null;
                        vertices=sampled;break;
                    default: return null;
                }
                count += vertices.Length;
                if (count > 100000) throw new InvalidDataException("CAD hatch boundary budget exceeded");
                if (vertices.Length < 2 || (points.Count > 0 && Distance(points[^1],vertices[0]) > 1e-6)) return null;
                points.AddRange(points.Count > 0 ? vertices.Skip(1) : vertices);
            }
            if (points.Count < 4 || Distance(points[0],points[^1]) > 1e-6) return null;
            loops.Add(points.Select(p => matrix.Point(p.X,p.Y)).ToArray());
        }
        return loops.ToArray();
    }
    static double Distance(XYZ a, XYZ b) => Math.Sqrt(Math.Pow(a.X-b.X,2)+Math.Pow(a.Y-b.Y,2));
}
