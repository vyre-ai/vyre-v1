import SwiftUI
import VyreKit

/// Chats, agents, people and files under one field. What the phone knows is there with each letter; the server adds to it.
struct SearchPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var words = ""
    @State private var people = Answer("access.principals.list", ["kind": "person", "status": "active", "limit": 100])
    /// Chats with the words in a message, and the message.
    @State private var said: [(chat: String, message: String, words: String)] = []
    @State private var folders: [JSON] = []
    @State private var files: [JSON] = []
    /// Files with the words inside them, not in their name.
    @State private var holds: [JSON] = []
    @State private var looking = false
    @State private var noLine = false
    @FocusState private var typing: Bool

    var body: some View {
        let q = words.trimmed
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if q.isEmpty {
                        Heading("Lately")
                        if model.rows.isEmpty {
                            Text(model.list == nil ? "Loading" : "No chats yet.").font(.subheadline).foregroundStyle(Theme.ink3).padding(22)
                        }
                        Rows(items: Array(model.rows.sorted { $0.lastAt > $1.lastAt }.prefix(6))) { ChatLine(row: $0) }
                    } else {
                        found(q)
                    }
                }
                .padding(.bottom, 20)
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                TextField("Chats, people, agents, files", text: $words)
                    .focused($typing).autocorrectionDisabled().submitLabel(.search)
                    .padding(.horizontal, 18).frame(minHeight: 48)
                    .glass(Capsule())
                    .padding(.horizontal, 12).padding(.vertical, 8)
            }
            .background(Theme.floor.ignoresSafeArea())
            .navigationTitle("Search").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Close", systemImage: "xmark") { here.leave() }.labelStyle(.iconOnly) }
            }
        }
        .onAppear { typing = true }
        .follows(here.session, people)
        .task(id: q) { await look(q) }
    }

    @ViewBuilder private func found(_ q: String) -> some View {
        let chats = model.rows.filter { (model.title($0) ?? "").localizedStandardContains(q) || ($0.preview ?? "").localizedStandardContains(q) }
        let more = said.filter { hit in !chats.contains { $0.threadId == hit.chat } }
        let agents = here.mates.filter { $0["name"].text.localizedStandardContains(q) || $0["role"].text.localizedStandardContains(q) }
        let had = Set(files.map { $0["fileId"].text })
        let holds = self.holds.filter { !had.contains($0["id"].text) }
        let persons = people.json["principals"].list.filter { $0["name"].text.localizedStandardContains(q) && $0["id"].text != here.account.personId }
        if !chats.isEmpty || !more.isEmpty {
            Heading("Chats")
            Rows(items: Array(chats.prefix(8))) { ChatLine(row: $0) }
            ForEach(more.prefix(8), id: \.chat) { hit in
                if !chats.isEmpty || hit.chat != more.first?.chat { Hair() }
                SaidRow(chat: hit.chat, message: hit.message, words: hit.words)
            }
        }
        if !agents.isEmpty {
            Heading("Agents")
            ForEach(agents, id: \.["agentId"].text) { agent in
                let id = agent["agentId"].text
                if agent != agents.first { Hair() }
                Button { here.show(.agent(id)) } label: {
                    Line(title: agent["name"].text, note: agent["role"].text) { AgentFace(id: id, size: 42, state: model.state(id, here)) }
                }
                .buttonStyle(RowPress())
            }
        }
        if !persons.isEmpty {
            Heading("People")
            ForEach(persons, id: \.["id"].text) { person in
                if person != persons.first { Hair() }
                Button { here.show(.person(person["id"].text)) } label: {
                    Line(title: person["name"].text, note: person["title"].text) { PersonMark(id: person["id"].text, name: person["name"].text) }
                }
                .buttonStyle(RowPress())
            }
        }
        if !folders.isEmpty || !files.isEmpty || !holds.isEmpty {
            Heading("Files")
            ForEach(folders, id: \.["folderId"].text) { one in
                if one != folders.first { Hair() }
                FolderRow(folder: one, note: [one.pathWords, one.insideWords].filter { !$0.isEmpty }.joined(separator: ", "))
            }
            ForEach(files, id: \.["fileId"].text) { one in
                if one != files.first || !folders.isEmpty { Hair() }
                FileRow(file: one)
            }
            ForEach(holds, id: \.["id"].text) { one in
                if one != holds.first || !folders.isEmpty || !files.isEmpty { Hair() }
                Button { here.show(.file(FileRef(id: one["id"].text, name: one["title"].text))) } label: {
                    Line(title: one["title"].text, note: one["snippet"].text.withoutMarks) { Square(symbol: FileKind.symbol(name: one["title"].text, kind: "")) }
                }
                .buttonStyle(RowPress())
            }
        }
        if noLine {
            note("\(LineNote.words(model.cause, here)). Only what is on this iPhone was searched.")
        } else if chats.isEmpty, more.isEmpty, agents.isEmpty, persons.isEmpty, folders.isEmpty, files.isEmpty, holds.isEmpty {
            note(looking ? "Looking" : "Nothing with these words. Ask an agent to look for it.")
            if !looking {
                Button("Ask an agent") {
                    model.drafts[NewPage.key] = "Find this for me: \(q)"
                    here.new()
                }
                .buttonStyle(Quiet()).font(.body.weight(.semibold)).padding(.horizontal, 22)
            }
        }
    }

    private func note(_ words: String) -> some View {
        Text(words).font(.subheadline).foregroundStyle(Theme.ink3).padding(.horizontal, 22).padding(.vertical, 14)
    }

    private func look(_ q: String) async {
        (said, folders, files, holds, noLine) = ([], [], [], [], false)
        guard q.count > 1 else { return looking = false }
        looking = true
        try? await Task.sleep(for: .seconds(0.2))
        guard !Task.isCancelled else { return }
        // each stands there as soon as it is found: one that takes long does not hold back the others
        // by the words only: a search by meaning takes a server seconds, and it answers nothing else meanwhile
        async let inChats: Void = ask("chat.search", ["q": .string(q), "mode": "keyword", "limit": 20]) { found in
            var seen = Set<String>()
            said = found["hits"].list.map { ($0["threadId"].text, $0["messageId"].text, $0["snippet"].text) }.filter { seen.insert($0.0).inserted }
        }
        async let byFolder: Void = ask("files.folder.search", ["q": .string(q), "scope": "folders", "limit": 8]) { folders = $0["folders"].list }
        async let byName: Void = ask("files.list", ["q": .string(q), "limit": 12]) { files = $0["files"].list }
        async let byWords: Void = ask("search.query", ["q": .string(q), "types": ["file"], "limit": 12]) { holds = $0["hits"].list }
        _ = await (inChats, byFolder, byName, byWords)
        guard !Task.isCancelled else { return }
        looking = false
    }

    private func ask(_ capability: String, _ input: JSON, _ take: @MainActor @Sendable (JSON) -> Void) async {
        do {
            let found = try await here.session.ask(capability, input)
            if !Task.isCancelled { take(found) }
        } catch CallError.unreachable {
            if !Task.isCancelled { noLine = true }
        } catch {}
    }
}

/// A chat found by words in one of its messages, with those words under its name.
private struct SaidRow: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let chat: String
    let message: String
    let words: String

    var body: some View {
        let row = model.row(chat)
        Button { here.go(to: message, in: chat) } label: {
            Line(title: row.flatMap(model.title) ?? " ", note: words.withoutMarks) {
                if let row { ChatMark(row: row, state: .idle) } else { Square(symbol: "bubble.left") }
            }
        }
        .buttonStyle(RowPress())
    }
}

extension String {
    /// The search puts what it found in brackets.
    var withoutMarks: String { replacingOccurrences(of: "[", with: "").replacingOccurrences(of: "]", with: "") }
}
