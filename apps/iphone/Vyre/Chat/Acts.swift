import SwiftUI
import VyreKit

/// Copy, read aloud and the heart as quiet icons, 44 points to press.
struct Acts: View {
    let message: Message
    let speaker: Speaker
    let hearted: Bool
    let heart: (Bool) -> Void
    @State private var copied = false

    var body: some View {
        let speaking = speaker.speaking == message.messageId
        HStack(spacing: 2) {
            button(copied ? "checkmark" : "doc.on.doc", "Copy") {
                UIPasteboard.general.string = message.body
                copied = true
                Task {
                    try? await Task.sleep(for: .seconds(1.5))
                    copied = false
                }
            }
            button(speaking ? "waveform" : "speaker.wave.2", speaking ? "Stop reading" : "Read aloud") {
                speaker.toggle(message.messageId, message.body)
            }
            .symbolEffect(.variableColor.iterative, isActive: speaking)
            HeartButton(on: hearted, set: heart)
        }
        .padding(.leading, -13)
    }

    private func button(_ symbol: String, _ name: String, _ press: @escaping () -> Void) -> some View {
        Button(action: press) {
            Image(systemName: symbol)
                .font(.subheadline)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(Theme.ink3)
        .accessibilityLabel(name)
    }
}
