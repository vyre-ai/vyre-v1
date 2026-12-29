import SwiftUI

// The eight bodies, copied from shapes.ts. All numbers are in a 100 by 100 box.

/// The highlight: centre, radii and rotation in degrees.
struct FaceHighlight: Sendable {
    let cx: CGFloat
    let cy: CGFloat
    let rx: CGFloat
    let ry: CGFloat
    let angle: CGFloat
}

struct FaceShape: Sendable {
    let d: String
    /// y at the crown
    let top: CGFloat
    /// shoulder y
    let sh: CGFloat
    /// eye line
    let ey: CGFloat
    /// half the eye spacing
    let ex: CGFloat
    /// half width at the eye line
    let w: CGFloat
    let highlight: FaceHighlight

    init(_ d: String, top: CGFloat, sh: CGFloat, ey: CGFloat, ex: CGFloat, w: CGFloat, highlight: FaceHighlight? = nil) {
        self.d = d
        self.top = top
        self.sh = sh
        self.ey = ey
        self.ex = ex
        self.w = w
        self.highlight = highlight ?? FaceHighlight(cx: 40, cy: top + 9, rx: 20, ry: 7.5, angle: -12)
    }

    static let pebble = FaceShape("M52 27C75 27 88 41 87 60C86 78 70 88 49 88C28 88 13 79 13 61C13 42 29 27 52 27Z", top: 27, sh: 31, ey: 60, ex: 12, w: 37)

    static let all: [String: FaceShape] = [
        "pebble": pebble,
        "drop": FaceShape("M50 15C57 27 84 42 84 63C84 79 69 89 50 89C31 89 16 79 16 63C16 42 43 27 50 15Z", top: 15, sh: 37, ey: 64, ex: 11.5, w: 33),
        "square": FaceShape("M50 25C78 25 85 32 85 57C85 82 78 89 50 89C22 89 15 82 15 57C15 32 22 25 50 25Z", top: 25, sh: 26, ey: 59, ex: 12.5, w: 35),
        "dome": FaceShape("M15 62C15 39 30 25 50 25C70 25 85 39 85 62V76C85 84 80 89 72 89H28C20 89 15 84 15 76Z", top: 25, sh: 29, ey: 61, ex: 12.5, w: 35),
        "bean": FaceShape("M55 21C73 21 83 35 81 52C80 63 84 70 82 79C80 88 69 91 51 90C31 89 18 80 19 63C20 52 27 46 29 37C31 27 40 21 55 21Z", top: 21, sh: 24, ey: 60, ex: 11.5, w: 31),
        "cloud": FaceShape("M27 89C16 89 11 81 13 73C8 68 9 57 17 54C15 43 25 35 35 37C39 28 49 24 58 28C68 24 80 32 80 43C89 45 92 56 87 63C93 71 88 88 76 89Z", top: 27, sh: 33, ey: 65, ex: 12.5, w: 37),
        "wavy": FaceShape("M16 58C16 38 31 25 50 25C69 25 84 38 84 58V84Q72.7 93 61.3 85Q50 93 38.7 85Q27.3 93 16 84Z", top: 25, sh: 29, ey: 58, ex: 12, w: 34),
        "hex": FaceShape(hexPath, top: 25, sh: 25, ey: 60, ex: 12, w: 36, highlight: FaceHighlight(cx: 43, cy: 33, rx: 13, ry: 4.5, angle: 0)),
    ]

    /// A six-sided body with rounded corners, built the same way as on the web.
    private static var hexPath: String {
        func tenth(_ v: Double) -> Double { (v * 10).rounded() / 10 }
        let points: [(x: Double, y: Double)] = (0..<6).map { i in
            let angle = Double(i) * Double.pi / 3
            return (tenth(50 + 37 * cos(angle)), tenth(57 + 37 * sin(angle)))
        }
        let radius = 16.0
        func toward(_ a: (x: Double, y: Double), _ b: (x: Double, y: Double)) -> String {
            let length = hypot(b.x - a.x, b.y - a.y)
            return "\(tenth(a.x + (b.x - a.x) * radius / length)) \(tenth(a.y + (b.y - a.y) * radius / length))"
        }
        var d = ""
        for i in 0..<6 {
            let p = points[i]
            d += (i == 0 ? "M" : "L") + toward(p, points[(i + 5) % 6])
            d += "Q\(p.x) \(p.y) " + toward(p, points[(i + 1) % 6])
        }
        return d + "Z"
    }
}
