import SwiftUI

// One agent face, `size` points square. Blinking and other idle motion are not ported; only the working ring turns.

enum FaceState: String {
    case resting, awake, idle, listening, thinking, working, writing, needs, done, error
}

struct FaceView: View {
    private let recipe: FaceRecipe
    private let size: CGFloat
    private let state: FaceState

    @Environment(\.colorScheme) private var colorScheme

    init(id: String, size: CGFloat, state: FaceState = .idle) {
        recipe = FaceRecipe(id: id)
        self.size = size
        self.state = state
    }

    private var shape: FaceShape { FaceShape.all[recipe.shape] ?? .pebble }
    private var colour: FaceColour { FaceColour.all[recipe.colour] ?? .coral }
    private var theme: FaceTheme { FaceTheme(dark: colorScheme == .dark, colour: colour) }

    /// Below 19 points a face is two big eyes; more detail comes with size.
    private var tier: Int {
        size < 19 ? -1 : size < 28 ? 0 : size < 40 ? 1 : size < 64 ? 2 : 3
    }

    var body: some View {
        // Antennas and the like may reach past the box, so the canvas is a little larger than the frame.
        let bleed = size * 0.12
        let theme = theme
        Color.clear
            .frame(width: size, height: size)
            .overlay {
                Canvas { context, _ in
                    context.translateBy(x: bleed, y: bleed)
                    context.scaleBy(x: size / 100, y: size / 100)
                    let brush = FaceBrush(context: context)
                    drawFace(brush)
                    drawMark(brush, theme: theme)
                }
                .frame(width: size + bleed * 2, height: size + bleed * 2)
            }
            .overlay {
                if state == .working && size >= 19 {
                    FaceRing(size: size, color: theme.line)
                }
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    private func drawFace(_ brush: FaceBrush) {
        let s = shape
        let c = colour
        let t = tier
        let ink = size < 19 ? FaceRGB(0x140E0B).color : c.ink.color
        let feature = FaceFeature(name: recipe.feature, shape: s, colour: c, ink: ink)
        let showFeature = t >= 1 && size >= feature.minSize
        let outline = FacePath.parse(s.d)

        if t >= 3 {
            brush.ellipse(50, 91.5, 27, 3.4, Color.black.opacity(0.12))
        }
        if showFeature { feature.drawBack(brush) }
        brush.fill(outline, c.body.color)

        if t >= 0 {
            var inside = brush
            inside.context.clip(to: outline)
            inside.ellipse(50, s.ey + 44, 52, 25, c.shade.color)
            if t >= 3 {
                let h = s.highlight
                var tilted = inside
                tilted.context.translateBy(x: h.cx, y: h.cy)
                tilted.context.rotate(by: .degrees(h.angle))
                tilted.ellipse(0, 0, h.rx, h.ry, Color.white.opacity(0.11))
            }
        }
        if showFeature { feature.drawOver(brush) }

        if t >= 3 && recipe.feature != "cheeks" && recipe.feature != "freckles" {
            FaceFeature.drawCheeks(brush, shape: s, opacity: state == .done ? 0.42 : 0.24)
        }
        if showFeature { feature.drawFace(brush) }

        let expression = FaceExpression(state: state, shape: s, tier: t, ink: ink)
        if t >= 2 {
            expression.drawBrows(brush)
            expression.drawMouth(brush)
        }
        expression.drawEyes(brush)
        if showFeature { feature.drawFront(brush) }
    }

    /// The small mark: amber for needs you, green for done, red for error, and the working dot on a tiny face.
    private func drawMark(_ brush: FaceBrush, theme: FaceTheme) {
        let color: Color
        switch state {
        case .needs: color = theme.amber
        case .done: color = theme.green
        case .error: color = theme.red
        case .working where size < 19: color = theme.line
        default: return
        }
        let diameter: CGFloat = size < 19 ? 4.5 : size < 28 ? 5 : size < 48 ? 6.5 : min(12, size * 0.095)
        let rim: CGFloat = size < 28 ? 1 : 1.5
        let unit = 100 / size
        let r = diameter / 2 * unit
        let sw = rim * unit
        let inset: CGFloat = size >= 40 ? 3 : 0
        let cx = 100 - r - sw / 2 - inset
        let cy = r + sw / 2 + inset
        if size >= 40 { brush.circle(cx, cy, r + sw / 2, theme.ring) }
        brush.circle(cx, cy, r, color)
    }
}

/// Working: a thin arc travelling on a faint ring, one turn in 2.4 seconds. Still when Reduce Motion is on.
private struct FaceRing: View {
    let size: CGFloat
    let color: Color

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Circle().stroke(color.opacity(0.24), lineWidth: 1.5)
            TimelineView(.animation(paused: reduceMotion)) { timeline in
                let turn = reduceMotion ? 0 : timeline.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 2.4) / 2.4
                Circle()
                    .trim(from: 0, to: 0.18)
                    .stroke(color, style: StrokeStyle(lineWidth: 1.6, lineCap: .round))
                    .rotationEffect(.degrees(-90 + turn * 360))
            }
        }
        // Radius 49 of 100.
        .frame(width: size * 0.98, height: size * 0.98)
    }
}

/// An agent's own face, as Team shows it. An empty round until it is known, so that no other face flashes by.
struct AgentFace: View {
    @Environment(AppModel.self) private var model
    let id: String
    let size: CGFloat
    var state: FaceState = .idle

    var body: some View {
        if let faces = model.faces {
            FaceView(id: faces[id] ?? id, size: size, state: state)
        } else {
            Circle().fill(Theme.soft).frame(width: size, height: size).accessibilityHidden(true)
        }
    }
}
