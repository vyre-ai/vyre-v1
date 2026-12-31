import SwiftUI
import VyreKit

/// A sent message whose words are in the box again.
struct Editing: Equatable {
    let message: Message
    /// What was half written before, and comes back after.
    let before: String
}

/// Says over the box that it changes a message, with a way out.
struct EditBar: View {
    let message: Message
    let cancel: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text("Editing").font(.footnote.weight(.semibold))
                Text(verbatim: message.body.trimmed).font(.footnote).foregroundStyle(Theme.ink3).lineLimit(1)
            }
            .padding(.leading, 10)
            .overlay(alignment: .leading) { Rectangle().fill(Theme.ink).frame(width: 2) }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            Button(action: cancel) {
                Image(systemName: "xmark").font(.footnote).foregroundStyle(Theme.ink3)
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("Leave it as it was")
        }
        .padding(.leading, 14).padding(.vertical, 2)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18))
    }
}

extension AppModel {
    func edit(_ message: Message) {
        let chat = message.threadId
        replies[chat] = nil
        edits[chat] = Editing(message: message, before: edits[chat]?.before ?? drafts[chat] ?? "")
        drafts[chat] = message.body
    }

    func leaveEdit(_ chat: String) {
        guard let edit = edits.removeValue(forKey: chat) else { return }
        drafts[chat] = edit.before
    }
}
