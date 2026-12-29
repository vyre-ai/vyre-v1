import SwiftUI

// Short drawing helpers over a GraphicsContext that is already scaled to the 100 box.

struct FaceBrush {
    var context: GraphicsContext

    static func ellipsePath(_ cx: CGFloat, _ cy: CGFloat, _ rx: CGFloat, _ ry: CGFloat) -> Path {
        Path(ellipseIn: CGRect(x: cx - rx, y: cy - ry, width: rx * 2, height: ry * 2))
    }

    func fill(_ path: Path, _ color: Color) {
        context.fill(path, with: .color(color))
    }

    func fill(_ d: String, _ color: Color) {
        fill(FacePath.parse(d), color)
    }

    func ellipse(_ cx: CGFloat, _ cy: CGFloat, _ rx: CGFloat, _ ry: CGFloat, _ color: Color) {
        fill(Self.ellipsePath(cx, cy, rx, ry), color)
    }

    func circle(_ cx: CGFloat, _ cy: CGFloat, _ r: CGFloat, _ color: Color) {
        ellipse(cx, cy, r, r, color)
    }

    func roundedRect(_ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat, radius: CGFloat, _ color: Color) {
        let rect = CGRect(x: x, y: y, width: width, height: height)
        fill(Path(roundedRect: rect, cornerRadius: radius, style: .circular), color)
    }

    /// Round caps. Line art (.ks on the web) also has round joins.
    func stroke(_ path: Path, _ color: Color, width: CGFloat, join: CGLineJoin = .round) {
        context.stroke(path, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: join, miterLimit: 4))
    }

    func stroke(_ d: String, _ color: Color, width: CGFloat, join: CGLineJoin = .round) {
        stroke(FacePath.parse(d), color, width: width, join: join)
    }
}
