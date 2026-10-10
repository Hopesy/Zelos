using ACadSharp.Entities;
using CSMath;

namespace ZelosDrawing.Cad;

internal static class SplineBoundary
{
    // Homogeneous de Boor evaluation. Hatch control-point Z is a weight, not elevation.
    public static XYZ[]? Sample(Hatch.BoundaryPath.Spline spline)
    {
        var controls=spline.ControlPoints.ToArray();var knots=spline.Knots.ToArray();var degree=spline.Degree;
        if(degree<1 || degree>10 || controls.Length<=degree || knots.Length!=controls.Length+degree+1 ||
            knots.Any(k=>!double.IsFinite(k)) || knots.Zip(knots.Skip(1)).Any(k=>k.First>k.Second)) return null;
        if(controls.Any(p=>!double.IsFinite(p.X)||!double.IsFinite(p.Y)||(spline.IsRational&&(!double.IsFinite(p.Z)||p.Z<=0))))return null;
        var output=new List<XYZ>();
        for(var span=degree;span<controls.Length;span++) {
            var start=knots[span];var end=knots[span+1];if(end<=start)continue;
            for(var step=0;step<=16;step++) {
                if(output.Count>4096)return null;
                var u=start+(end-start)*step/16;
                var points=new double[degree+1][];
                for(var j=0;j<=degree;j++) {
                    var control=controls[span-degree+j];var weight=spline.IsRational?control.Z:1;
                    points[j]=[control.X*weight,control.Y*weight,weight];
                }
                for(var r=1;r<=degree;r++)for(var j=degree;j>=r;j--) {
                    var index=span-degree+j;var denom=knots[index+degree-r+1]-knots[index];
                    var alpha=denom==0?0:(u-knots[index])/denom;
                    for(var k=0;k<3;k++)points[j][k]=(1-alpha)*points[j-1][k]+alpha*points[j][k];
                }
                var p=points[degree];if(p[2]<=0 || p.Any(v=>!double.IsFinite(v)))return null;
                output.Add(new XYZ(p[0]/p[2],p[1]/p[2],0));
            }
        }
        return output.Count>=2?output.ToArray():null;
    }
}
