import SwiftUI

// The ten features from shapes.ts. A feature is drawn behind the body, over it, on the face, or in front of the eyes.

struct FaceFeature {
    let name: String
    let shape: FaceShape
    let colour: FaceColour
    let ink: Color

    /// The smallest size that shows it.
    var minSize: CGFloat { name == "cheeks" || name == "freckles" ? 40 : 28 }

    private var deep: Color { colour.deep.color }
    private var shade: Color { colour.shade.color }
    private let sides: [CGFloat] = [-1, 1]

    init(name: String, shape: FaceShape, colour: FaceColour, ink: Color) {
        self.name = name
        self.shape = shape
        self.colour = colour
        self.ink = ink
    }

    func drawBack(_ brush: FaceBrush) {
        let s = shape
        switch name {
        case "antenna":
            brush.stroke("M50 \(s.top + 2)Q50 \(s.top - 7) 54 \(s.top - 12)", deep, width: 3.4, join: .miter)
            brush.circle(55, s.top - 14, 4.8, deep)
        case "ears":
            for k in sides {
                brush.circle(50 + k * 21, s.sh, 9.5, shade)
                brush.circle(50 + k * 21, s.sh, 4.6, deep.opacity(0.55))
            }
        case "horns":
            for k in sides {
                let x = 50 + k * 15, b = s.sh + 4
                var d = "M\(x - k * 5.5) \(b)"
                d += "C\(x - k * 5) \(b - 8) \(x + k * 1) \(b - 13) \(x + k * 4) \(b - 15)"
                d += "C\(x + k * 3.5) \(b - 9) \(x + k * 6) \(b - 4) \(x + k * 6) \(b)Z"
                brush.fill(d, deep)
            }
        case "sprout":
            brush.stroke("M50 \(s.top + 3)V\(s.top - 7)", deep, width: 3, join: .miter)
            var left = "M50 \(s.top - 6)C44 \(s.top - 6) 38 \(s.top - 10) 37 \(s.top - 17)"
            left += "C44 \(s.top - 17) 49 \(s.top - 13) 50 \(s.top - 6)Z"
            brush.fill(left, deep)
            var right = "M50 \(s.top - 6)C56 \(s.top - 8) 61 \(s.top - 13) 62 \(s.top - 20)"
            right += "C55 \(s.top - 20) 50 \(s.top - 15) 50 \(s.top - 6)Z"
            brush.fill(right, shade)
        case "headphones":
            var d = "M\(50 - s.w + 1) \(s.ey - 4)"
            d += "C\(50 - s.w + 1) \(s.top - 17) \(50 + s.w - 1) \(s.top - 17) \(50 + s.w - 1) \(s.ey - 4)"
            brush.stroke(d, deep, width: 4.4, join: .miter)
        default:
            break
        }
    }

    func drawOver(_ brush: FaceBrush) {
        guard name == "cap" else { return }
        let s = shape
        brush.fill("M25 \(s.sh + 6)C26 \(s.top - 8) 74 \(s.top - 8) 75 \(s.sh + 6)Z", deep)
        brush.roundedRect(56, s.sh + 3, 30, 5.5, radius: 2.75, deep)
        brush.circle(50, s.top - 3.5, 2.6, shade)
    }

    static func drawCheeks(_ brush: FaceBrush, shape s: FaceShape, opacity: Double) {
        for k: CGFloat in [-1, 1] {
            brush.ellipse(50 + k * (s.ex + 7.5), s.ey + 8.5, 5.6, 3.6, FaceRGB(0xFF6F61).color.opacity(opacity))
        }
    }

    func drawFace(_ brush: FaceBrush) {
        let s = shape
        switch name {
        case "cheeks":
            Self.drawCheeks(brush, shape: s, opacity: 0.42)
        case "freckles":
            for k in sides {
                let x = 50 + k * (s.ex + 6), y = s.ey + 8
                let dot = deep.opacity(0.7)
                brush.circle(x - 3, y, 1.4, dot)
                brush.circle(x + 1.5, y - 1.5, 1.4, dot)
                brush.circle(x + 1, y + 2.5, 1.4, dot)
            }
        default:
            break
        }
    }

    func drawFront(_ brush: FaceBrush) {
        let s = shape
        let left = 50 - s.ex, right = 50 + s.ex
        switch name {
        case "glasses":
            for x in [left, right] {
                let lens = FaceBrush.ellipsePath(x, s.ey, 8.6, 8.6)
                brush.fill(lens, Color.white.opacity(0.18))
                brush.stroke(lens, ink, width: 2.8)
            }
            brush.stroke("M\(left + 8.6) \(s.ey - 1)Q50 \(s.ey - 4) \(right - 8.6) \(s.ey - 1)", ink, width: 2.8)
        case "monocle":
            brush.stroke(FaceBrush.ellipsePath(right, s.ey, 9, 9), ink, width: 2.8)
            brush.stroke("M\(right + 6) \(s.ey + 7)Q\(right + 10) \(s.ey + 16) \(right + 4) \(s.ey + 22)", ink.opacity(0.55), width: 1.6)
        case "headphones":
            for k in sides {
                brush.roundedRect(50 + k * (s.w + 1) - 5, s.ey - 13, 10, 19, radius: 5, deep)
            }
        default:
            break
        }
    }
}
