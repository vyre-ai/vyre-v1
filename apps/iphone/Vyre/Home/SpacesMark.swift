import SwiftUI
import VyreKit

/// The Vyre mark where Home has its name. With more than one Space a press gives the list of them; with one it is only the mark.
struct SpacesMark: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    /// What the other Spaces are called, by account.
    @State private var names: [String: String] = [:]

    var body: some View {
        Group {
            if model.others.isEmpty {
                VyreMark().accessibilityElement().accessibilityAddTraits(.isHeader)
            } else {
                Menu {
                    Picker("Space", selection: Binding(get: { here.account.id }, set: { turn($0) })) {
                        Text(verbatim: here.space).tag(here.account.id)
                        ForEach(model.others) { Text(verbatim: names[$0.id] ?? $0.shortAddress).tag($0.id) }
                    }
                } label: {
                    VyreMark().frame(minWidth: 52, minHeight: 52, alignment: .leading).contentShape(Rectangle())
                }
                .accessibilityHint("Opens the list of Spaces")
            }
        }
        .accessibilityLabel("Vyre, \(here.space)")
        .task(id: model.others) {
            await withTaskGroup(of: Void.self) { group in
                for account in model.others { group.addTask { await read(account) } }
            }
        }
    }

    private func read(_ account: Account) async {
        guard let session = await model.session(account) else { return }
        for await next in await session.look("spaces.get") {
            if let name = next.answer?["space"]["name"].text.nonEmpty { names[account.id] = name }
        }
    }

    private func turn(_ id: String) {
        guard let account = model.others.first(where: { $0.id == id }) else { return }
        Task { await model.turn(to: account) }
    }
}

extension Account {
    /// For a Space whose name this phone has not read yet.
    var shortAddress: String { address.url.host() ?? name }
}

/// The V of the app's icon in the colour of the words, without its tile.
struct VyreMark: View {
    var height: CGFloat = 32

    var body: some View {
        Canvas { context, size in
            let step = size.width / CGFloat(Self.dots[0].count)
            for (y, line) in Self.dots.enumerated() {
                for (x, dot) in line.enumerated() where dot > 0 {
                    // the sizes are hundredths of the drawing, where one step is 2.91
                    let radius = CGFloat(dot) / 291 * step
                    let middle = CGPoint(x: (CGFloat(x) + 0.5) * step, y: (CGFloat(y) + 0.5) * step)
                    context.fill(Path(ellipseIn: CGRect(x: middle.x - radius, y: middle.y - radius, width: 2 * radius, height: 2 * radius)), with: .color(Theme.ink))
                }
            }
        }
        .frame(width: height * CGFloat(Self.dots[0].count) / CGFloat(Self.dots.count), height: height)
    }

    /// Row by row, from apps/app/public/vyre-mark.svg.
    private static let dots: [[Int]] = [
        [0, 19, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 24, 114, 112, 20],
        [19, 111, 110, 0, 0, 0, 0, 0, 0, 0, 0, 0, 113, 131, 129, 85],
        [0, 116, 125, 32, 0, 0, 0, 0, 0, 0, 0, 0, 82, 126, 126, 53],
        [0, 30, 125, 118, 18, 0, 0, 0, 0, 0, 0, 0, 27, 42, 27, 0],
        [0, 0, 105, 126, 79, 0, 0, 0, 0, 0, 0, 112, 109, 18, 0, 0],
        [0, 0, 22, 121, 123, 25, 0, 0, 0, 0, 56, 126, 113, 0, 0, 0],
        [0, 0, 0, 64, 126, 114, 0, 0, 0, 21, 121, 124, 26, 0, 0, 0],
        [0, 0, 0, 0, 117, 126, 41, 0, 0, 99, 126, 85, 0, 0, 0, 0],
        [0, 0, 0, 0, 29, 124, 119, 20, 29, 124, 119, 19, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 98, 126, 93, 118, 126, 40, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 21, 121, 131, 127, 114, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 56, 126, 123, 25, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 102, 64, 0, 0, 0, 0, 0, 0, 0],
    ]
}
