import SwiftUI

// The eyes, brows and mouth that say the state. Port of draw.ts.

struct FaceExpression {
    let state: FaceState
    let shape: FaceShape
    /// How much detail the size carries, -1 to 3.
    let tier: Int
    let ink: Color

    private var xl: CGFloat { 50 - shape.ex }
    private var xr: CGFloat { 50 + shape.ex }
    private var y: CGFloat { shape.ey }

    /// One decimal, as the web rounds its eye sizes.
    private func tenth(_ v: CGFloat) -> CGFloat { (v * 10).rounded() / 10 }

    func drawEyes(_ brush: FaceBrush) {
        switch state {
        case .resting: arc(brush, dy: 4.6, width: 3.2)
        case .done: arc(brush, dy: -7.5, width: 3.6)
        case .working: open(brush, 5.1, 5.9, glint: 1.6)
        case .writing: open(brush, 4.9, 5.6, glint: 1.5)
        case .needs: open(brush, 5.5, 6.9, glint: 2.1)
        case .error: open(brush, 4.5, 5.4, glint: 1.5)
        case .thinking: open(brush, 4.9, 6.1, glint: 1.7)
        case .awake, .idle, .listening: open(brush, 5.2, 6.4, glint: 1.9)
        }
    }

    private var scale: CGFloat {
        switch tier {
        case ..<0: 1.6
        case 0: 1.32
        case 1: 1.12
        default: 1
        }
    }

    private func open(_ brush: FaceBrush, _ rx: CGFloat, _ ry: CGFloat, glint: CGFloat) {
        let sc = scale
        for x in [xl, xr] {
            brush.ellipse(x, y, tenth(rx * sc), tenth(ry * sc), ink)
            if tier >= 1 {
                brush.circle(tenth(x + rx * sc * 0.34), tenth(y - ry * sc * 0.4), glint, .white)
            }
        }
    }

    private func arc(_ brush: FaceBrush, dy: CGFloat, width: CGFloat) {
        let sc = scale
        for x in [xl, xr] {
            let from = "M\(x - 5.8 * sc) \(y + (dy > 0 ? -1 : 2))"
            brush.stroke(from + "q\(5.8 * sc) \(dy * sc) \(11.6 * sc) 0", ink, width: tenth(width * sc))
        }
    }

    func drawBrows(_ brush: FaceBrush) {
        switch state {
        case .needs:
            brush.stroke("M\(xl - 4.5) \(y - 11.5)q4.5 -2.6 9 0M\(xr - 4.5) \(y - 11.5)q4.5 -2.6 9 0", ink, width: 2.8)
        case .error:
            brush.stroke("M\(xl - 6) \(y - 9)L\(xl + 4) \(y - 13)M\(xr + 6) \(y - 9)L\(xr - 4) \(y - 13)", ink, width: 3)
        case .thinking:
            brush.stroke("M\(xl - 4.5) \(y - 12)q4.5 -2.4 9 0M\(xr - 4.5) \(y - 12)q4.5 -2.4 9 0", ink, width: 2.8)
        default:
            break
        }
    }

    func drawMouth(_ brush: FaceBrush) {
        let m = y + 11
        switch state {
        case .needs: brush.stroke("M46 \(m - 0.5)q4 3.8 8 0", ink, width: 2.8)
        case .working: brush.stroke("M47.5 \(m + 0.5)q2.5 1.2 5 0", ink, width: 2.6)
        case .done: brush.stroke("M45 \(m - 1)q5 5.5 10 0", ink, width: 3)
        case .error: brush.stroke("M44.5 \(m + 1.5)q2.75 -3 5.5 0t5.5 0", ink, width: 2.6)
        default: break
        }
    }
}
