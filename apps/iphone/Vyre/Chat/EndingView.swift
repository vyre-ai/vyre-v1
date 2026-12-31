import SwiftUI
import VyreKit

/// How a piece of work ended, under what it said, with what can be done about it.
struct EndingView: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let ending: Ending
    @State private var starting = false

    var body: some View {
        switch ending {
        case .line(let words): quiet(words)
        case .waits(let words, let turnId):
            VStack(alignment: .leading, spacing: 0) {
                quiet(words)
                if let turnId { again("Go on now", turnId).buttonStyle(Quiet()).font(.subheadline.weight(.semibold)) }
            }
        case .failed(let failure):
            VStack(alignment: .leading, spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(verbatim: failure.words).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink)
                    if !failure.help.isEmpty { Text(verbatim: failure.help).font(.subheadline).foregroundStyle(Theme.ink2) }
                }
                .accessibilityElement(children: .combine)
                if failure.turnId != nil || failure.account {
                    HStack(spacing: 8) {
                        if failure.account { Button("AI accounts") { here.go(.page(.accounts)) }.buttonStyle(Small(go: false)) }
                        if let turnId = failure.turnId { again("Try again", turnId).buttonStyle(Small()) }
                    }
                }
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.soft, in: RoundedRectangle(cornerRadius: 18))
        }
    }

    private func quiet(_ words: String) -> some View {
        Text(verbatim: words).font(.footnote).foregroundStyle(Theme.ink3).fixedSize(horizontal: false, vertical: true)
    }

    private func again(_ name: String, _ turnId: String) -> some View {
        Button(starting ? "Starting" : name) {
            starting = true
            Task {
                do {
                    try await here.session.ask("engine.turn.retry", ["turnId": .string(turnId)])
                    // its answer comes on the live line and takes this place
                    try? await Task.sleep(for: .seconds(4))
                } catch { model.said = AppModel.words(error) }
                starting = false
            }
        }
        .disabled(starting)
    }
}

/// A button that is only as wide as its words.
struct Small: ButtonStyle {
    var go = true

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.subheadline.weight(.semibold))
            .padding(.horizontal, 16).frame(minHeight: 44)
            .foregroundStyle(go ? Theme.actInk : Theme.ink)
            .background(go ? Theme.act : Theme.card, in: Capsule())
            .contentShape(Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}
