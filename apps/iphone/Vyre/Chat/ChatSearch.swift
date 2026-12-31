import SwiftUI
import VyreKit

/// The words of one chat. What the phone has is there with each letter; the server adds what is further back.
struct ChatSearch: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let threadId: String
    @State private var words = ""
    @State private var chat: Chat?
    @State private var further: [Hit] = []
    @State private var looking = false
    @State private var noLine = false
    @FocusState private var typing: Bool

    struct Hit: Identifiable, Equatable {
        let id: String
        let author: Party
        let words: String
        let at: Double
    }

    var body: some View {
        let q = words.trimmed
        let found = q.isEmpty ? [] : hits(q)
        InsidePage(title: "Search in this chat") {
            ForEach(found) { hit in
                if hit != found.first { Divider().padding(.leading, 22) }
                Button { here.go(to: hit.id, in: threadId) } label: { HitRow(hit: hit, name: name(hit.author)) }.buttonStyle(RowPress())
            }
            if found.isEmpty {
                InsideNote(q.isEmpty ? "Words from any message here." : looking ? "Looking" : noLine ? "\(LineNote.words(model.cause, here)). Only what is on this iPhone was searched." : "Nothing with these words in this chat.")
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            TextField("Search in this chat", text: $words)
                .focused($typing).autocorrectionDisabled().submitLabel(.search)
                .padding(.horizontal, 18).frame(minHeight: 48)
                .glass(Capsule())
                .padding(.horizontal, 12).padding(.vertical, 8)
        }
        .onAppear { typing = true }
        .task { for await next in await here.session.chat(threadId) { chat = next } }
        .task(id: q) { await look(q) }
    }

    private func name(_ who: Party) -> String { who.id == here.account.personId ? "You" : model.name(who) }

    /// Newest first, each message once.
    private func hits(_ q: String) -> [Hit] {
        let near: [Hit] = (chat?.rows ?? []).compactMap { row in
            guard case .saved(let one) = row, one.body.localizedStandardContains(q) else { return nil }
            return Hit(id: one.messageId, author: one.author, words: Self.around(q, one.body), at: one.createdAt)
        }
        let had = Set(near.map(\.id))
        return (near + further.filter { !had.contains($0.id) }).sorted { $0.at > $1.at }
    }

    /// The line with the words, not the whole message.
    static func around(_ q: String, _ body: String) -> String {
        let lines = body.split(separator: "\n").map(String.init)
        guard let line = lines.first(where: { $0.localizedStandardContains(q) }) ?? lines.first else { return "" }
        guard let place = line.localizedStandardRange(of: q), line.distance(from: line.startIndex, to: place.lowerBound) > 40 else { return line }
        return "\u{2026}" + line[line.index(place.lowerBound, offsetBy: -30)...]
    }

    private func look(_ q: String) async {
        (further, noLine) = ([], false)
        guard q.count > 1 else { return looking = false }
        looking = true
        try? await Task.sleep(for: .seconds(0.25))
        guard !Task.isCancelled else { return }
        do {
            let found = try await here.session.ask("chat.search", ["q": .string(q), "mode": "keyword", "threadId": .string(threadId), "limit": 30])
            guard !Task.isCancelled else { return }
            further = found["hits"].list.map {
                Hit(id: $0["messageId"].text, author: Party(kind: $0["author"]["kind"].text, id: $0["author"]["id"].text), words: $0["snippet"].text.withoutMarks, at: $0["at"].number ?? 0)
            }
        } catch CallError.unreachable {
            if !Task.isCancelled { noLine = true }
        } catch {}
        if !Task.isCancelled { looking = false }
    }
}

private struct HitRow: View {
    let hit: ChatSearch.Hit
    let name: String

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline) {
                Text(verbatim: name).font(.subheadline.weight(.semibold))
                Spacer(minLength: 8)
                Text(When.short(When.date(hit.at))).font(.footnote).foregroundStyle(Theme.ink3)
            }
            Text(verbatim: hit.words).font(.subheadline).foregroundStyle(Theme.ink2).lineLimit(2).multilineTextAlignment(.leading)
        }
        .foregroundStyle(Theme.ink)
        .padding(.horizontal, 22).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
