import SwiftUI
import VyreKit

/// The question at the top of a chat: what an agent wants, with Deny and Review.
struct AskPanel: View {
    let ask: Ask
    let review: () -> Void
    let deny: () -> Void

    var body: some View {
        VStack(spacing: 6) {
            Text(ask.title).font(.title2.weight(.semibold)).multilineTextAlignment(.center)
            if !ask.summary.isEmpty {
                Text(ask.summary).foregroundStyle(Theme.ink2).multilineTextAlignment(.center).lineLimit(4)
            }
            HStack(spacing: 8) {
                Button("Don't allow", action: deny).buttonStyle(AskButton(go: false))
                Button("Review", action: review).buttonStyle(AskButton(go: true))
            }
            .padding(.top, 12)
        }
        .foregroundStyle(Theme.ink)
        .padding(18)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 28))
        .shadow(color: .black.opacity(0.1), radius: 12, y: 6)
        .padding(.horizontal, 12).padding(.vertical, 6)
    }
}

/// Everything that would happen, read before the yes.
struct AskSheet: View {
    let asker: String
    let ask: Ask
    let card: Ask.Card
    /// Answers, and says on the chat when it did not work.
    let answer: (_ allow: Bool) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var sending = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text(asker).font(.subheadline).foregroundStyle(Theme.ink3)
                Text(ask.title).font(.title2.weight(.semibold))
                if !card.summary.isEmpty { Text(verbatim: card.summary).foregroundStyle(Theme.ink2) }
                ForEach(Array(card.notes.enumerated()), id: \.offset) { _, note in
                    Text(verbatim: note).font(.subheadline).foregroundStyle(Theme.ink2)
                }
                if !card.facts.isEmpty { facts }
                if !card.body.isEmpty {
                    // exactly the letters that would be sent, never drawn as formatting
                    Text(verbatim: card.body).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16).background(Theme.soft, in: RoundedRectangle(cornerRadius: 20))
                }
                if !ask.why.isEmpty { Text(ask.why).font(.footnote).foregroundStyle(Theme.ink2) }
                if !card.canAllow {
                    Text("This phone cannot show all of it. Allow it on your computer.")
                        .font(.footnote).foregroundStyle(Theme.amber)
                }
            }
            .padding(20)
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 10) {
                HStack(spacing: 8) {
                    Button("Don't allow") { send(false) }.buttonStyle(AskButton(go: false))
                    if card.canAllow { Button("Allow") { send(true) }.buttonStyle(AskButton(go: true)) }
                }
                .disabled(sending)
            }
            .padding(20)
            // words that scroll past the buttons must not show through them
            .background(Theme.card)
        }
        .foregroundStyle(Theme.ink)
        .presentationBackground(Theme.card)
        // words that would be sent are read in full height, not through a slot
        .presentationDetents(card.body.isEmpty ? [.medium, .large] : [.large])
        .presentationDragIndicator(.visible)
    }

    private var facts: some View {
        VStack(spacing: 0) {
            ForEach(Array(card.facts.enumerated()), id: \.offset) { index, fact in
                if index > 0 { Divider() }
                HStack(alignment: .firstTextBaseline, spacing: 16) {
                    Text(fact.label).foregroundStyle(Theme.ink3)
                    Spacer(minLength: 0)
                    Text(verbatim: fact.value).multilineTextAlignment(.trailing).textSelection(.enabled)
                }
                .font(.subheadline).padding(.vertical, 10)
            }
        }
        .padding(.horizontal, 16).background(Theme.soft, in: RoundedRectangle(cornerRadius: 20))
    }

    private func send(_ allow: Bool) {
        sending = true
        Task {
            await answer(allow)
            // closed also after a refusal: a second press on this sheet would answer words that may have changed
            dismiss()
        }
    }
}

private struct AskButton: ButtonStyle {
    let go: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.body.weight(.semibold))
            .frame(maxWidth: .infinity).frame(height: 50)
            .foregroundStyle(go ? Theme.actInk : Theme.ink)
            .background(go ? Theme.act : Theme.soft, in: Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}
