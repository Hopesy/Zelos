using System.Text.Json;
using System.Text.Encodings.Web;
using ACadSharp.IO;
using ZelosDrawing.Cad;

// A single file per process: the caller enforces timeout and isolates parser failures.
if (args.Length != 2)
{
    Console.Error.WriteLine("Usage: zelos-cad <source.dwg|source.dxf> <scene.json>");
    return 2;
}
try
{
    var warnings = new HashSet<string>();
    void Notification(object sender, NotificationEventArgs e)
    {
        if (warnings.Count < 100) warnings.Add(e.Message);
    }
    var suffix = Path.GetExtension(args[0]).ToLowerInvariant();
    var doc = suffix switch
    {
        ".dwg" => DwgReader.Read(args[0], Notification),
        ".dxf" => DxfReader.Read(args[0], Notification),
        _ => throw new ArgumentException("Only DWG and DXF are supported")
    };
    var scene = new SceneConverter().Convert(doc);
    scene.ParserWarnings = warnings.Order().ToArray();
    using var stream = new FileStream(args[1], FileMode.CreateNew);
    JsonSerializer.Serialize(stream, scene, new JsonSerializerOptions
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    });
    return 0;
}
catch (Exception e)
{
    Console.Error.WriteLine($"CAD conversion failed: {e.Message}");
    return 1;
}
