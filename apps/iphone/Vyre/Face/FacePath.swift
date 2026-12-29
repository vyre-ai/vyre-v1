import SwiftUI

// A small reader for SVG path data, so the web's path strings can be copied as they are.
// It knows the commands the faces use: M L H V C Q T Z, upper and lower case.

enum FacePath {
    private enum Token {
        case command(Character)
        case number(CGFloat)
    }

    private static func tokens(_ d: String) -> [Token] {
        var out: [Token] = []
        var digits = ""
        func flush() {
            if let value = Double(digits) { out.append(.number(CGFloat(value))) }
            digits = ""
        }
        for ch in d {
            if ch.isNumber || ch == "." {
                digits.append(ch)
            } else if ch == "-" {
                flush()
                digits.append(ch)
            } else {
                flush()
                if ch.isLetter { out.append(.command(ch)) }
            }
        }
        flush()
        return out
    }

    static func parse(_ d: String) -> Path {
        var path = Path()
        var list = tokens(d)[...]
        var command: Character = "M"
        var at = CGPoint.zero
        var start = CGPoint.zero
        /// The last quadratic control point, which T mirrors.
        var control: CGPoint?

        func number() -> CGFloat {
            if case .number(let value)? = list.first {
                list = list.dropFirst()
                return value
            }
            return 0
        }

        while let token = list.first {
            if case .command(let c) = token {
                command = c
                list = list.dropFirst()
                if c == "Z" || c == "z" {
                    path.closeSubpath()
                    at = start
                    control = nil
                    continue
                }
            }
            let base = command.isLowercase ? at : .zero
            func point() -> CGPoint {
                let x = number()
                let y = number()
                return CGPoint(x: base.x + x, y: base.y + y)
            }
            var nextControl: CGPoint?
            switch command.uppercased() {
            case "M":
                at = point()
                start = at
                path.move(to: at)
                // Further pairs after a move are lines.
                command = command.isLowercase ? "l" : "L"
            case "L":
                at = point()
                path.addLine(to: at)
            case "H":
                at.x = base.x + number()
                path.addLine(to: at)
            case "V":
                at.y = base.y + number()
                path.addLine(to: at)
            case "C":
                let c1 = point()
                let c2 = point()
                at = point()
                path.addCurve(to: at, control1: c1, control2: c2)
            case "Q":
                let c = point()
                at = point()
                path.addQuadCurve(to: at, control: c)
                nextControl = c
            case "T":
                let c = control.map { CGPoint(x: 2 * at.x - $0.x, y: 2 * at.y - $0.y) } ?? at
                at = point()
                path.addQuadCurve(to: at, control: c)
                nextControl = c
            default:
                // An unknown command: stop rather than loop.
                return path
            }
            control = nextControl
        }
        return path
    }
}
