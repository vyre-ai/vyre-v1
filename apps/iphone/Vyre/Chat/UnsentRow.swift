import SwiftUI
import VyreKit

/// A message on its way, or one that waits for the person to decide.
struct UnsentRow: View {
    @Environment(AppModel.self) private var model
    let item: Unsent
    let session: Session
    @State private var failed = false

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            ForEach(Array((item.files ?? []).enumerated()), id: \.offset) { _, file in
                Label { Text(verbatim: file.name).lineLimit(1) } icon: { Image(systemName: FileKind.symbol(name: file.name, kind: "")) }
                    .font(.subheadline).foregroundStyle(Theme.ink2)
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .background(Theme.soft, in: RoundedRectangle(cornerRadius: 18)).opacity(0.6)
            }
            if !item.body.isEmpty {
                Mine(text: item.body).opacity(0.6)
                    .contextMenu {
                        Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = item.body }
                        if (item.files ?? []).isEmpty { Button("Edit", systemImage: "pencil") { takeBack(again: true) } }
                        Button("Delete", systemImage: "trash", role: .destructive) { takeBack(again: false) }
                    }
            }
            switch item.state {
            case .waiting:
                Image(systemName: "clock").font(.footnote).foregroundStyle(Theme.ink3).accessibilityLabel("Not sent yet")
            case .held(let why):
                Label(failed ? "That did not work. Try again." : Self.words(why), systemImage: "exclamationmark.circle")
                    .font(.footnote).foregroundStyle(Theme.amber).multilineTextAlignment(.trailing)
                HStack(spacing: 20) {
                    Button("Delete", role: .destructive) { run { try await session.discard(item.id) } }
                    Button("Send now") { run { try await session.sendAnyway(item.id) } }.fontWeight(.semibold)
                }
                .font(.subheadline)
                .frame(minHeight: 44)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    static func words(_ why: Unsent.Why) -> String {
        switch why {
        case .lateYes: "Not sent. This yes is too old to send by itself."
        case .old: "Not sent. You wrote this more than a day ago."
        case .refused(let refusal): refusal.message
        }
    }

    /// `again` puts its words back in the box.
    private func takeBack(again: Bool) {
        Task {
            do { try await session.discard(item.id) } catch { return model.said = AppModel.words(error) }
            if again { model.drafts[item.threadId] = [item.body, model.drafts[item.threadId] ?? ""].filter { !$0.isEmpty }.joined(separator: "\n") }
        }
    }

    private func run(_ work: @escaping @Sendable () async throws -> Void) {
        Task {
            do {
                try await work()
                failed = false
            } catch {
                failed = true
            }
        }
    }
}
