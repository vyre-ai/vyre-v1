import SwiftUI
import VyreKit

/// A folder: the chats started in it, what is in it, and a box that starts an agent there.
struct FolderPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    let name: String
    @State private var folder: Answer
    @State private var inside: Answer
    @State private var chats: Answer

    init(id: String, name: String) {
        (self.id, self.name) = (id, name)
        _folder = State(initialValue: Answer("files.folder.get", ["folderId": .string(id)]))
        _inside = State(initialValue: Answer("files.list", ["folder": .string(id), "limit": 200, "sort": "name"]))
        _chats = State(initialValue: Answer("threads.list", ["folderId": .string(id), "kind": ["chat"], "order": "latest", "limit": 20]))
    }

    var body: some View {
        let rows = chats.json["threads"].list.compactMap { ChatRow(thread: $0) }.map { model.row($0.threadId) ?? $0 }
        let (folders, files) = (inside.json["folders"].list, inside.json["files"].list)
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if !rows.isEmpty {
                    Heading("Chats here")
                    Rows(items: rows) { ChatLine(row: $0) }
                }
                Heading("Files")
                if folders.isEmpty && files.isEmpty { Calm(answer: inside, empty: "Nothing in here yet.") }
                LazyVStack(spacing: 0) {
                    ForEach(folders, id: \.["folderId"].text) { one in
                        if one != folders.first { Hair() }
                        FolderRow(folder: one, note: one.insideWords)
                    }
                    ForEach(files, id: \.["fileId"].text) { file in
                        if file != files.first || !folders.isEmpty { Hair() }
                        FileRow(file: file)
                    }
                }
                if !inside.json["next"].text.isEmpty {
                    Text("The first 200. Search finds the others.").font(.footnote).foregroundStyle(Theme.ink3).padding(22)
                }
            }
            .padding(.bottom, 20)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) { FolderBox(folder: FolderRef(id: id, name: name), worksHere: rows.first { $0.agents.count == 1 }?.agents.first) }
        .background(Theme.floor.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .principal) { Crumbs(folder: folder.json["folder"], name: name) } }
        .follows(here.session, folder, inside, chats)
    }
}

/// Where the folder is. A press on the one before goes there.
private struct Crumbs: View {
    @Environment(Here.self) private var here
    let folder: JSON
    let name: String

    var body: some View {
        let names = (folder["path"].text.isEmpty ? name : folder["path"].text).split(separator: "/").map(String.init)
        let shown = names.enumerated().map { $0 == 0 && $1 == "Personal" ? "Only you" : $1 }
        HStack(spacing: 6) {
            if shown.count > 1 {
                Button(shown[shown.count - 2]) {
                    here.go(.folder(folder["parentId"].text, shown[shown.count - 2]))
                }
                .buttonStyle(.plain).foregroundStyle(Theme.ink3)
                .disabled(folder["parentId"].text.isEmpty)
                Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Theme.ink3).accessibilityHidden(true)
            }
            Text(shown.last ?? name).fontWeight(.semibold).foregroundStyle(Theme.ink).layoutPriority(1)
        }
        .font(.subheadline).lineLimit(1)
        .frame(maxWidth: 260)
    }
}

/// "Ask <name> in <folder>". A press on the face picks somebody else.
private struct FolderBox: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let folder: FolderRef
    /// The agent of the newest chat here, asked again unless another one is picked.
    let worksHere: String?
    @State private var agentId = ""
    @State private var picked: [Picked] = []
    @State private var sending = false
    @State private var trouble: String?
    @FocusState private var typing: Bool

    var body: some View {
        @Bindable var model = model
        let key = "folder:" + folder.id
        let who = agentId.isEmpty ? worksHere ?? here.usual(model) : agentId
        let words = Binding(get: { model.drafts[key] ?? "" }, set: { model.drafts[key] = $0 })
        VStack(spacing: 6) {
            if let trouble { Text(trouble).font(.footnote).foregroundStyle(Theme.amber) }
            WordBox(prompt: "Ask \(model.name(Party(kind: "agent", id: who))) in \(folder.name)", words: words, picked: $picked, sending: sending, typing: $typing) {
                guard !who.isEmpty else { return }
                sending = true
                Task {
                    defer { sending = false }
                    do {
                        let place = try await here.session.start(
                            Opening(agentIds: [who], folderId: folder.id), saying: words.wrappedValue.trimmed, files: picked.map(\.chosen))
                        here.startedWith[place] = Opening(agentIds: [who], folderId: folder.id)
                        (model.drafts[key], picked, typing) = ("", [], false)
                        here.go(.chat(place))
                    } catch { trouble = "Your message could not be saved. It is still here." }
                }
            } lead: {
                Menu {
                    Picker("Who to ask", selection: Binding(get: { who }, set: { agentId = $0 })) {
                        ForEach(here.mates, id: \.["agentId"].text) { Text(verbatim: $0["name"].text).tag($0["agentId"].text) }
                    }
                } label: {
                    AgentFace(id: who, size: 38).frame(width: 44, height: 44)
                }
                .accessibilityLabel("\(model.name(Party(kind: "agent", id: who))). Pick another agent")
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
    }
}

extension Here {
    /// The one that is asked when nobody was picked: the last one talked to, else the person's own.
    @MainActor func usual(_ model: AppModel) -> String {
        let all = mates.map { $0["agentId"].text }
        let last = model.rows.first { row in row.agents.count == 1 && all.contains(row.agents[0]) }?.agents.first
        return last ?? all.first ?? ""
    }
}
