namespace ZelosDrawing.Cad;

public sealed class Scene
{
    public string SchemaVersion { get; } = "1.0";
    public string Converter { get; } = "zelos-cad/2 ACadSharp/3.8.0";
    public string[] ParserWarnings { get; set; } = [];
    public List<SceneLayout> Layouts { get; } = [];
}
public sealed class SceneLayout(string name, bool paperSpace)
{
    public string Name { get; } = name;
    public bool PaperSpace { get; } = paperSpace;
    public List<Primitive> Entities { get; } = [];
    public Dictionary<string, int> Issues { get; } = [];
    public List<SceneIssue> IssueDetails { get; } = [];
    public int ViewportCount { get; set; }
    public List<SceneViewport> Viewports { get; } = [];
}
public sealed class SceneViewport
{
    public string Handle { get; set; } = "";
    public bool RepresentsPaper { get; set; }
    public short ActiveStatus { get; set; }
    public int Status { get; set; }
    public double Width { get; set; }
    public double Height { get; set; }
    public double ViewHeight { get; set; }
    public double[] ViewCenter { get; set; } = [];
    public double[] ViewTarget { get; set; } = [];
    public double[] ViewDirection { get; set; } = [];
    public double TwistAngle { get; set; }
    public bool HasBoundary { get; set; }
    public string[] FrozenLayers { get; set; } = [];
}
public sealed class SceneIssue
{
    public string Code { get; set; } = "";
    public string Handle { get; set; } = "";
    public int EntityStart { get; set; } = -1;
    public int EntityCount { get; set; }
}
public sealed class Primitive
{
    public string Kind { get; set; } = "path";
    public string Handle { get; set; } = "";
    public string Layer { get; set; } = "";
    public double[][] Points { get; set; } = [];
    public double[][][] Contours { get; set; } = [];
    public bool Closed { get; set; }
    public bool Filled { get; set; }
    public string Text { get; set; } = "";
    public double[] Origin { get; set; } = [];
    public double[] U { get; set; } = [];
    public double[] V { get; set; } = [];
    public double AlignX { get; set; }
    public double AlignY { get; set; }
    public string Font { get; set; } = "";
    public string TextFormat { get; set; } = "plain";
    public double BoxWidth { get; set; }
    public double LineSpacing { get; set; } = 1;
}

// Column-vector affine composition; keeps reflection and non-uniform nested scales.
public readonly record struct Affine(double A, double B, double C, double D, double X, double Y)
{
    public static Affine Identity => new(1, 0, 0, 1, 0, 0);
    public double[] Point(double x, double y) => [A*x + C*y + X, B*x + D*y + Y];
    public double[] Vector(double x, double y) => [A*x + C*y, B*x + D*y];
    public Affine Then(Affine child) => new(
        A*child.A + C*child.B, B*child.A + D*child.B,
        A*child.C + C*child.D, B*child.C + D*child.D,
        A*child.X + C*child.Y + X, B*child.X + D*child.Y + Y);
}
