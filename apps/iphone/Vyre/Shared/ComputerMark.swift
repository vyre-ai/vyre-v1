import SwiftUI
import VyreKit

/// A computer drawn flat, the same drawing as in Vyre on the computer: a Mac, another laptop, or a server.
struct ComputerMark: View {
    enum Kind { case mac, other, server }
    let kind: Kind
    var width: CGFloat = 52
    @Environment(\.colorScheme) private var scheme

    init(_ machine: JSON, width: CGFloat = 52) {
        self.width = width
        if machine["kind"].text != "computer" {
            kind = .server
        } else {
            kind = machine["os"].text.range(of: "darwin|mac", options: [.regularExpression, .caseInsensitive]) != nil ? .mac : .other
        }
    }

    var body: some View {
        let top: CGFloat = kind == .server ? 90 : 0
        let tall: CGFloat = kind == .server ? 106 : 196
        Canvas { paper, size in
            paper.scaleBy(x: size.width / 320, y: size.width / 320)
            paper.translateBy(x: 0, y: -top)
            let shell = scheme == .dark ? Color(white: 0.42) : Color(red: 0.82, green: 0.83, blue: 0.85)
            let line = scheme == .dark ? Color(white: 0.28) : Color(red: 0.70, green: 0.71, blue: 0.73)
            let glass = scheme == .dark ? Color(white: 0.06) : Color(red: 0.16, green: 0.16, blue: 0.18)
            func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ corner: CGFloat, _ colour: Color) {
                paper.fill(Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: corner), with: .color(colour))
            }
            switch kind {
            case .server:
                box(8, 94, 304, 98, 14, shell)
                for y in [110.0, 134, 158] { box(30, y, 260, 10, 5, line) }
            case .mac:
                box(34, 2, 252, 178, 13, shell)
                box(41, 9, 238, 158, 7, glass)
                paper.fill(
                    Path(roundedRect: CGRect(x: 5, y: 177, width: 310, height: 14), cornerRadii: .init(bottomLeading: 11, bottomTrailing: 11)),
                    with: .color(shell))
                paper.fill(
                    Path(roundedRect: CGRect(x: 134, y: 177, width: 52, height: 6), cornerRadii: .init(bottomLeading: 5, bottomTrailing: 5)),
                    with: .color(line))
            case .other:
                box(34, 4, 252, 172, 6, shell)
                box(42, 12, 236, 154, 2, glass)
                box(6, 177, 308, 15, 3, shell)
                box(136, 181, 48, 3, 1.5, line)
            }
        }
        .frame(width: width, height: width * tall / 320)
        .accessibilityHidden(true)
    }
}

/// What a row of `machines.list` says about itself.
extension JSON {
    var machineName: String { self["nickname"].text.isEmpty ? self["name"].text : self["nickname"].text }

    /// How full it is, 0 to 100, by what is tightest on it. Nil while it does not answer.
    var busy: Int? {
        guard self["online"].isTrue, let room = self["room"]["score"].number else { return nil }
        return Int(max(0, min(100, 100 - room)).rounded())
    }

    var isAlmostFull: Bool { (busy ?? 0) > 85 }

    var roomWords: String {
        guard let busy else { return asleepWords }
        if self["draining"].isTrue { return "No new work here" }
        return busy > 85 ? "Almost full" : busy >= 50 ? "Some room" : "Lots of room"
    }

    var asleepWords: String {
        guard let seen = self["lastSeenAt"].number, seen > 0 else { return "Asleep" }
        // last evening is still a time, not a date
        let then = When.date(seen)
        return "Asleep since \(Date().timeIntervalSince(then) < 18 * 3600 ? When.time(then) : When.short(then))"
    }

    /// "Your Mac", "The server", "Your computer".
    var machineKind: String {
        if self["kind"].text == "space" { return "The server" }
        let word = self["kind"].text == "server" ? "server" : self["os"].text.lowercased().contains("mac") ? "Mac" : "computer"
        return self["mine"].isTrue ? "Your \(word)" : word.prefix(1).uppercased() + word.dropFirst()
    }
}
