using ACadSharp;
using ACadSharp.Entities;
using ACadSharp.Tables;
using CSMath;

namespace ZelosDrawing.Cad;

public sealed class SceneConverter
{
    const int MaxEntities = 500_000;
    int visited;
    double globalLineScale = 1;
    SceneLayout current = null!;
    string activeHandle = "";
    readonly HashSet<ulong> blockStack = [];

    public Scene Convert(CadDocument document)
    {
        var scene = new Scene();
        visited = 0;
        globalLineScale = document.Header.LineTypeScale;
        foreach (var layout in document.Layouts.OrderBy(l => l.TabOrder))
        {
            current = new SceneLayout(layout.Name, layout.IsPaperSpace);
            foreach (var entity in layout.AssociatedBlock.Entities)
                Visit(entity, Affine.Identity, null, "", 0);
            scene.Layouts.Add(current);
        }
        return scene;
    }
    void Issue(string key)
    {
        current.Issues[key] = current.Issues.GetValueOrDefault(key) + 1;
        current.IssueDetails.Add(new SceneIssue { Code = key, Handle = activeHandle });
    }
    static bool Visible(Layer? layer) => layer == null || (layer.IsOn && ((int)layer.Flags & 1) == 0 && layer.PlotFlag);
    bool Plane(XYZ normal)
    {
        if (Math.Abs(normal.X) + Math.Abs(normal.Y) < 1e-8 && Math.Abs(normal.Z - 1) < 1e-8) return true;
        Issue("unsupported-object-coordinate-system"); return false;
    }
    void Visit(Entity e, Affine matrix, Layer? inherited, string trail, int depth, LineType? inheritedLineType = null)
    {
        var previous = activeHandle;
        activeHandle = trail + e.Handle.ToString("X");
        var handle = activeHandle; var start = current.Entities.Count; var firstIssue = current.IssueDetails.Count;
        try { VisitCore(e, matrix, inherited, trail, depth, inheritedLineType); }
        finally {
            for (var i = firstIssue; i < current.IssueDetails.Count; i++)
                if (current.IssueDetails[i].EntityStart < 0 && current.IssueDetails[i].Handle == handle) {
                    current.IssueDetails[i].EntityStart = start;
                    current.IssueDetails[i].EntityCount = current.Entities.Count - start;
                }
            activeHandle = previous;
        }
    }
    void VisitCore(Entity e, Affine matrix, Layer? inherited, string trail, int depth, LineType? inheritedLineType)
    {
        if (++visited > MaxEntities || depth > 32) throw new InvalidDataException("CAD entity/depth budget exceeded");
        // A viewport's non-plot layer only hides its border. Record the camera
        // before layer filtering so host coverage can account for its contents.
        if (e is Viewport viewport) {
            current.ViewportCount++;
            current.Viewports.Add(new SceneViewport {
                Handle = activeHandle, RepresentsPaper = viewport.RepresentsPaper,
                ActiveStatus = viewport.ActiveStatus, Status = (int)viewport.Status,
                Width = viewport.Width, Height = viewport.Height, ViewHeight = viewport.ViewHeight,
                ViewCenter = [viewport.ViewCenter.X, viewport.ViewCenter.Y],
                ViewTarget = [viewport.ViewTarget.X, viewport.ViewTarget.Y, viewport.ViewTarget.Z],
                ViewDirection = [viewport.ViewDirection.X, viewport.ViewDirection.Y, viewport.ViewDirection.Z],
                TwistAngle = viewport.TwistAngle, HasBoundary = viewport.Boundary != null,
                FrozenLayers = viewport.FrozenLayers.Select(l => l.Name).ToArray()
            });
            return;
        }
        var layer = e.Layer?.Name == "0" && inherited != null ? inherited : e.Layer;
        if (e.IsInvisible || !Visible(layer)) return;
        var lineType = e.LineType;
        if (string.Equals(lineType?.Name, "ByLayer", StringComparison.OrdinalIgnoreCase)) lineType = layer?.LineType;
        if (string.Equals(lineType?.Name, "ByBlock", StringComparison.OrdinalIgnoreCase)) lineType = inheritedLineType;
        var handle = trail + e.Handle.ToString("X");
        switch (e)
        {
            case AttributeDefinition definition:
                // Variable definitions are not displayed; the insert's attribute value is.
                if (((int)definition.Flags & 2) != 0 && ((int)definition.Flags & 1) == 0)
                    Text(definition, matrix, layer, handle);
                return;
            case Insert insert:
                if (!Plane(insert.Normal)) return;
                if (insert.SpatialFilter != null) Issue("clipped-block");
                if (insert.Block.IsDynamic) Issue("dynamic-block");
                if (!string.IsNullOrEmpty(insert.Block.BlockEntity.XRefPath)) Issue("external-reference");
                if (!blockStack.Add(insert.Block.Handle)) { Issue("cyclic-block"); return; }
                if ((long)Math.Max(1, (int)insert.RowCount)*Math.Max(1, (int)insert.ColumnCount) > 10_000)
                    throw new InvalidDataException("CAD block array budget exceeded");
                var c = Math.Cos(insert.Rotation); var s = Math.Sin(insert.Rotation);
                var origin = insert.Block.BlockEntity.BasePoint;
                for (var row = 0; row < Math.Max(1, (int)insert.RowCount); row++)
                for (var col = 0; col < Math.Max(1, (int)insert.ColumnCount); col++)
                {
                    var child = new Affine(c*insert.XScale, s*insert.XScale, -s*insert.YScale, c*insert.YScale,
                        insert.InsertPoint.X + c*col*insert.ColumnSpacing - s*row*insert.RowSpacing,
                        insert.InsertPoint.Y + s*col*insert.ColumnSpacing + c*row*insert.RowSpacing);
                    child = child.Then(new Affine(1, 0, 0, 1, -origin.X, -origin.Y));
                    foreach (var item in insert.Block.Entities)
                        Visit(item, matrix.Then(child), layer, $"{handle}[{row},{col}]/", depth+1, lineType);
                }
                blockStack.Remove(insert.Block.Handle);
                // Attribute coordinates already belong to the parent's coordinate system.
                foreach (var attribute in insert.Attributes)
                    if (((int)attribute.Flags & 1) == 0) Visit(attribute, matrix, layer, handle+"/attr/", depth+1);
                return;
            case TextEntity text:
                Text(text, matrix, layer, handle); return;
            case MText text:
                if (!Plane(text.Normal)) return;
                var attachment = (int)text.AttachmentPoint - 1;
                if (text.HasColumns || (int)text.DrawingDirection == 3) Issue("mtext-layout-unsupported");
                AddText(text.Value, text.InsertPoint, text.Height, 1, text.Rotation, 0, 0,
                    (attachment % 3) * .5, 1 - (attachment / 3) * .5,
                    text.Style.Filename + ";" + text.Style.BigFontFilename, matrix, layer, handle,
                    "mtext", text.Height > 0 ? text.RectangleWidth / text.Height : 0, text.LineSpacing);
                return;
            case Line line:
                if (Math.Abs(line.StartPoint.Z-line.EndPoint.Z) > 1e-8) Issue("non-planar-line-projection");
                Path([line.StartPoint, line.EndPoint], false, false); return;
            case Arc arc:
                if (Plane(arc.Normal)) Path(Curve(arc.Center, arc.Radius, arc.Radius, 0, arc.StartAngle, arc.Sweep), false, false);
                return;
            case Circle circle:
                if (Plane(circle.Normal)) Path(Curve(circle.Center, circle.Radius, circle.Radius, 0, 0, Math.Tau), true, false);
                return;
            case Ellipse ellipse:
                if (Plane(ellipse.Normal)) Path(ellipse.PolygonalVertexes(128), ellipse.IsFullEllipse, false);
                return;
            case Spline spline:
                if (spline.TryPolygonalVertexes(Math.Clamp(spline.ControlPoints.Count*16, 32, 4096), out var vertices))
                    Path(vertices, spline.IsClosed, false);
                else Issue("unsupported-spline");
                return;
            case LwPolyline poly:
                if (!Plane(poly.Normal)) return;
                Path(Polyline(poly.Vertices.Select(v => (new XYZ(v.Location.X, v.Location.Y, poly.Elevation), v.Bulge)).ToList(), poly.IsClosed), poly.IsClosed, false);
                return;
            case Polyline2D poly:
                if (!Plane(poly.Normal)) return;
                Path(Polyline(poly.Vertices.Select(v => (v.Location, v.Bulge)).ToList(), poly.IsClosed), poly.IsClosed, false);
                return;
            case Solid solid:
                if (Plane(solid.Normal)) Path([solid.FirstCorner, solid.SecondCorner, solid.FourthCorner, solid.ThirdCorner], true, true);
                return;
            case Hatch hatch:
                if (!Plane(hatch.Normal)) return;
                var contours = SolidHatch.Contours(hatch, matrix);
                if (contours != null) {
                    current.Entities.Add(new Primitive { Kind="fill", Handle=handle, Layer=layer?.Name ?? "",
                        Contours=contours, Points=contours.SelectMany(p=>p).ToArray(), Filled=true, Closed=true });
                    return;
                }
                // Outline is recoverable, but pattern/fill are not equivalent to an outline.
                Issue("hatch-fill-approximation");
                foreach (var item in hatch.Explode()) Visit(item, matrix, layer, handle+"/hatch/", depth+1);
                return;
            default:
                Issue("unsupported-entity:" + e.GetType().Name); return;
        }
        void Path(IEnumerable<XYZ> points, bool closed, bool filled)
        {
            var vertices = points.ToArray();
            if (vertices.Any(p => !double.IsFinite(p.X) || !double.IsFinite(p.Y))) throw new InvalidDataException("Non-finite CAD coordinates");
            var pattern = lineType?.Segments.Select(s => s.Length*e.LineTypeScale*globalLineScale).ToArray() ?? [];
            if (!filled && lineType?.Segments.Any(s => s.IsShape || s.IsText) == true) Issue("complex-linetype-approximation");
            else if (!filled && pattern.Length > 1)
            {
                if (pattern.Any(p => !double.IsFinite(p)) || pattern.Sum(Math.Abs) < 1e-8)
                    throw new InvalidDataException("Invalid CAD linetype pattern");
                foreach (var stroke in LinePatterns.Strokes(vertices, closed, pattern)) Add(stroke, false);
                return;
            }
            Add(vertices, closed);
            void Add(XYZ[] vertices, bool close)
            {
                if (current.Entities.Count >= MaxEntities) throw new InvalidDataException("CAD output budget exceeded");
                var coords = vertices.Select(p => matrix.Point(p.X,p.Y)).ToArray();
                if (coords.Any(p => p.Any(v => !double.IsFinite(v)))) throw new InvalidDataException("Non-finite CAD coordinates");
                current.Entities.Add(new Primitive { Handle = handle, Layer = layer?.Name ?? "", Points = coords, Closed = close, Filled = filled });
            }
        }
    }
    void Text(TextEntity text, Affine matrix, Layer? layer, string handle)
    {
        if (!Plane(text.Normal)) return;
        var horizontal = (int)text.HorizontalAlignment; var vertical = (int)text.VerticalAlignment;
        if (horizontal is 3 or 5) Issue("fit-aligned-text-approximation");
        var position = horizontal == 0 && vertical == 0 ? text.InsertPoint : text.AlignmentPoint;
        AddText(text.Value, position, text.Height, text.WidthFactor, text.Rotation, text.ObliqueAngle, (int)text.Mirror,
            horizontal is 1 or 4 ? .5 : horizontal == 2 ? 1 : 0,
            vertical == 3 ? 1 : vertical == 2 || horizontal == 4 ? .5 : 0,
            text.Style.Filename + ";" + text.Style.BigFontFilename, matrix, layer, handle);
    }
    void AddText(string value, XYZ position, double height, double width, double rotation, double oblique, int mirror,
        double alignX, double alignY, string font, Affine matrix, Layer? layer, string handle,
        string textFormat = "plain", double boxWidth = 0, double lineSpacing = 1)
    {
        if (string.IsNullOrWhiteSpace(value) || height <= 0) return;
        var c = Math.Cos(rotation); var s = Math.Sin(rotation);
        var sx = (mirror & 2) != 0 ? -1 : 1; var sy = (mirror & 4) != 0 ? -1 : 1;
        current.Entities.Add(new Primitive { Kind = "text", Handle = handle, Layer = layer?.Name ?? "",
            Text = value, Origin = matrix.Point(position.X, position.Y),
            U = matrix.Vector(c*height*width*sx, s*height*width*sx),
            V = matrix.Vector((Math.Tan(oblique)*c-s)*height*sy, (Math.Tan(oblique)*s+c)*height*sy),
            AlignX = alignX, AlignY = alignY, Font = font,
            TextFormat = textFormat, BoxWidth = boxWidth, LineSpacing = lineSpacing });
    }
    internal static IEnumerable<XYZ> Curve(XYZ center, double rx, double ry, double rotation, double start, double sweep)
    {
        var count = Math.Max(8, (int)Math.Ceiling(Math.Abs(sweep) / Math.Tau * 128));
        for (var i=0; i<=count; i++)
        {
            var a = start + sweep * i/count; var x = rx*Math.Cos(a); var y = ry*Math.Sin(a);
            yield return new XYZ(center.X + x*Math.Cos(rotation)-y*Math.Sin(rotation), center.Y+x*Math.Sin(rotation)+y*Math.Cos(rotation), 0);
        }
    }
    internal static IEnumerable<XYZ> Polyline(List<(XYZ Point, double Bulge)> vertices, bool closed)
    {
        if (vertices.Count == 0) yield break;
        for (var i = 0; i < vertices.Count; i++)
        {
            var (p, bulge) = vertices[i]; yield return p;
            if ((!closed && i == vertices.Count-1) || Math.Abs(bulge) < 1e-10) continue;
            var q = vertices[(i+1)%vertices.Count].Point;
            var dx = q.X-p.X; var dy = q.Y-p.Y; var chord = Math.Sqrt(dx*dx+dy*dy);
            if (chord < 1e-10) continue;
            var offset = (1-bulge*bulge)/(4*bulge);
            var center = new XYZ((p.X+q.X)/2-dy*offset, (p.Y+q.Y)/2+dx*offset, 0);
            var radius = chord*(1+bulge*bulge)/(4*Math.Abs(bulge));
            foreach (var point in Curve(center, radius, radius, 0, Math.Atan2(p.Y-center.Y,p.X-center.X),4*Math.Atan(bulge)).Skip(1)) yield return point;
        }
    }
}
