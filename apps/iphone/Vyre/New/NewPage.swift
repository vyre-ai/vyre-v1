import SwiftUI
import VyreKit

/// The plus: a chat with an agent, one of its old chats, or a new agent. The keyboard is up at once.
struct NewPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let start: NewStart
    @State private var agentId = ""
    @State private var making = false
    @State private var folder: FolderRef?
    @State private var runsOn: RunsOn?
    @State private var people: [String] = []
    @State private var everyone = false
    @State private var picked: [Picked] = []
    @State private var sending = false
    @State private var trouble: String?
    @State private var draft: AgentDraft?
    /// From Home: the chat the words go on in.
    @State private var main: Here.MainChat?
    /// "New chat" was pressed: a chat of its own, not the main one.
    @State private var apart = false
    @FocusState private var typing: Bool

    /// No chat has this id, so what was typed waits under it.
    static let key = "new"

    var body: some View {
        @Bindable var model = model
        let words = Binding(get: { model.drafts[Self.key] ?? "" }, set: { model.drafts[Self.key] = $0 })
        NavigationStack {
            ScrollView {
                VStack(spacing: 0) {
                    if let draft {
                        MakeAgent(draft: draft) { self.draft = nil }
                    } else {
                        FacePicks(agentId: $agentId, making: $making)
                        SetUp(making: making, everyone: $everyone, folder: $folder, runsOn: $runsOn, people: $people)
                        if making { WhatShouldItDo { words.wrappedValue = $0 } } else if !toMain { GoOnWith(agentId: agentId) }
                    }
                }
            }
            .scrollDismissesKeyboard(.never)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if draft == nil {
                    VStack(spacing: 6) {
                        if let trouble { Text(trouble).font(.footnote).foregroundStyle(Theme.amber).multilineTextAlignment(.center) }
                        WordBox(
                            prompt: making ? "It should..." : "Ask \(name)", words: words, picked: $picked, sending: sending, typing: $typing,
                            send: { making ? describe(words.wrappedValue) : begin(words.wrappedValue) }
                        ) {
                            if !making { AttachButton(picked: $picked) }
                        }
                    }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                }
            }
            .background(Theme.floor.ignoresSafeArea())
            .navigationTitle(draft != nil || making ? "New agent" : toMain ? name : "New chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Close", systemImage: "xmark") { here.leave() }.labelStyle(.iconOnly)
                }
                if toMain, draft == nil {
                    ToolbarItem(placement: .topBarTrailing) { Button("New chat") { apart = true } }
                }
            }
        }
        .onAppear(perform: open)
        .onChange(of: here.agents.known) { if agentId.isEmpty { agentId = here.usual(model) } }
    }

    private var name: String { agentId.isEmpty ? "Vyre" : model.name(Party(kind: "agent", id: agentId)) }

    /// Still the plain page from Home: anything chosen here (another face, a folder, people) asks for a chat of its own.
    private var toMain: Bool {
        guard start.home, !apart, !making, let main, agentId == main.agentId else { return false }
        return folder == nil && people.isEmpty && !everyone && runsOn == nil
    }

    private func open() {
        guard agentId.isEmpty else { return }
        agentId = start.agentId ?? here.usual(model)
        making = start.making
        folder = start.folder
        if let id = start.fileId { picked = [Picked(name: start.fileName ?? "File", mime: "", data: Data(), fileId: id)] }
        typing = true
        guard start.home else { return }
        if let kept = here.keptMainChat { (main, agentId) = (kept, kept.agentId) }
        Task {
            let before = main?.agentId ?? agentId
            guard let now = await here.mainChat() else { return }
            main = now
            // the assistant is who Home asks, unless somebody else was picked meanwhile
            if agentId == before { agentId = now.agentId }
        }
    }

    /// The words are safe on the phone, then the chat opens with them in it. The server hears of it as soon as there is a line.
    private func begin(_ words: String) {
        guard !agentId.isEmpty else {
            trouble = "Pick who to ask first."
            return
        }
        sending = true
        let opening = Opening(
            agentIds: [agentId], people: people, folderId: folder?.id, runsOn: people.isEmpty ? runsOn?.place : nil)
        let into = toMain ? main?.threadId : nil
        Task {
            defer { sending = false }
            do {
                let place: String
                if let into {
                    try await here.session.send(words.trimmed, to: into, files: picked.map(\.chosen))
                    place = into
                } else {
                    place = try await here.session.start(opening, saying: words.trimmed, files: picked.map(\.chosen))
                }
                here.startedWith[place] = opening
                model.drafts[Self.key] = ""
                here.goUnder(.chat(place))
            } catch {
                trouble = "Your message could not be saved. It is still here."
            }
        }
    }

    private func describe(_ words: String) {
        sending = true
        trouble = nil
        Task {
            defer { sending = false }
            do {
                let made = try await here.session.ask("agents.draft", ["sentence": .string(words.trimmed)])
                draft = AgentDraft(said: words.trimmed, made, taken: here.agents.json["agents"].list, onlyMe: !everyone)
                typing = false
            } catch {
                trouble = AppModel.words(error)
            }
        }
    }
}
