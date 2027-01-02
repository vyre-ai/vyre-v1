import SwiftUI
import VyreKit

struct MessageRow: View {
    @Environment(AppModel.self) private var model
    let item: ChatItem
    let myId: String
    let speaker: Speaker
    let session: Session
    /// The agents that wait for a person.
    var stuck: [String] = []
    @State private var notSigned = false
    @State private var deleting = false

    var body: some View {
        switch item.row {
        case .saved(let message): saved(message)
        case .unsent(let unsent): UnsentRow(item: unsent, session: session)
        case .writing(let turn): writing(turn)
        }
    }

    @ViewBuilder private func saved(_ message: Message) -> some View {
        let sign = Sign.mine(message, myId)
        if message.kind == "system" || message.kind == "quiet" {
            VStack(spacing: 6) {
                if !message.body.isEmpty { Text(message.body).font(.footnote).foregroundStyle(Theme.ink3).multilineTextAlignment(.center) }
                ForEach(message.files) { FileTile(file: $0) }
                Ends(item.endings)
            }
        } else if message.author.id == myId {
            VStack(alignment: .trailing, spacing: 4) {
                ForEach(message.files) { file in
                    // a message of words has its menu on the words
                    if message.body.isEmpty { FileTile(file: file).contextMenu { actions(message) } } else { FileTile(file: file) }
                }
                if !message.body.isEmpty || message.files.isEmpty {
                    Mine(text: message.body, quoted: item.quoted, sign: sign)
                    .onTapGesture(count: 2) { give(Sign.heart, message) }
                    .contextMenu { actions(message) }
                    .modifier(SlideToReply { reply(message) })
                }
                if message.editedAt != nil { Text("Edited").font(.footnote).foregroundStyle(Theme.ink3) }
                Ends(item.endings)
                if notSigned { SignFailed() }
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
            .alert("Delete this message?", isPresented: $deleting) {
                Button("Cancel", role: .cancel) {}
                Button("Delete", role: .destructive) { delete(message) }
            } message: {
                Text("It goes for everyone in this chat.")
            }
        } else {
            VStack(alignment: .leading, spacing: 5) {
                Said(who: message.author, name: model.name(message.author), time: When.date(message.createdAt), working: false)
                if let quoted = item.quoted { Quoted(text: quoted) }
                if let steps = message.steps, !steps.isEmpty {
                    StepsLine(steps: steps)
                } else if message.stepCount > 0 {
                    Text(message.stepCount == 1 ? "1 step" : "\(message.stepCount) steps").font(.subheadline).foregroundStyle(Theme.ink3).padding(.vertical, 4)
                }
                if !message.body.isEmpty { MarkdownText(text: message.body) }
                ForEach(message.files) { FileTile(file: $0).padding(.top, 4) }
                ForEach(item.asked) { part in
                    // what still waits stands in the card above the box
                    if let question = part.question, let answered = Answered(question) {
                        AnsweredLine(answered: answered, time: When.date(message.createdAt))
                    }
                    if let plan = part.plan, let answered = Answered(plan) {
                        AnsweredLine(answered: answered, time: When.date(message.createdAt), plan: plan)
                    }
                }
                Ends(item.endings)
                if item.newestAnswer {
                    Acts(message: message, speaker: speaker, hearted: sign == Sign.heart) { _ in give(Sign.heart, message) }
                }
                if notSigned { SignFailed() }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // the newest answer shows its heart in the row under it
            .overlay(alignment: .topTrailing) {
                SignBadge(sign: item.newestAnswer && sign == Sign.heart ? nil : sign).offset(y: -6)
            }
            .contentShape(Rectangle())
            .onTapGesture(count: 2) { give(Sign.heart, message) }
            .contextMenu { actions(message) }
            .modifier(SlideToReply { reply(message) })
        }
    }

    /// While it works, what it does stands above the box. Here are only the words it has written.
    @ViewBuilder private func writing(_ turn: Turn) -> some View {
        let who = Party(kind: "agent", id: turn.agentId)
        // nothing moves while it can not go on
        let waits = !turn.ended && stuck.contains(turn.agentId)
        if !turn.text.isEmpty || turn.ended {
            VStack(alignment: .leading, spacing: 5) {
                Said(who: who, name: model.name(who), time: nil, working: !turn.ended && !waits)
                if turn.ended { StepsLine(steps: turn.steps) }
                if !turn.text.isEmpty { MarkdownText(text: turn.text) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder private func actions(_ message: Message) -> some View {
        let sign = Sign.mine(message, myId)
        ControlGroup {
            Button("Heart", systemImage: sign == Sign.heart ? "heart.fill" : "heart") { give(Sign.heart, message) }
            Button("Nod", systemImage: sign == Sign.nod ? "hand.thumbsup.fill" : "hand.thumbsup") { give(Sign.nod, message) }
        }
        .controlGroupStyle(.compactMenu)
        Section(When.time(When.date(message.createdAt))) {
            Button("Reply", systemImage: "arrowshape.turn.up.left") { reply(message) }
            Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = message.body }
            if message.author.id != myId {
                Button("Read aloud", systemImage: "speaker.wave.2") { speaker.toggle(message.messageId, message.body) }
            } else {
                if !message.body.isEmpty { Button("Edit", systemImage: "pencil") { model.edit(message) } }
                Button("Delete", systemImage: "trash", role: .destructive) { deleting = true }
            }
        }
    }

    private func delete(_ message: Message) {
        if model.edits[message.threadId]?.message.id == message.id { model.leaveEdit(message.threadId) }
        Task {
            // it stands there again when this fails, so only the reason has to be said
            do { try await session.delete(message) } catch { model.said = AppModel.words(error) }
        }
    }

    private func reply(_ message: Message) {
        let author = message.author.id == myId ? "You" : model.name(message.author)
        let text = message.body.isEmpty ? "A file" : message.body.trimmingCharacters(in: .whitespacesAndNewlines)
        model.replies[message.threadId] = Reply(id: message.messageId, author: author, text: text)
    }

    private func give(_ sign: String, _ message: Message) {
        Task {
            do {
                try await Sign.give(sign, to: message, myId: myId, session: session)
                notSigned = false
            } catch {
                notSigned = true
            }
        }
    }
}

private struct SignFailed: View {
    var body: some View {
        Text("That did not work. Try again.").font(.footnote).foregroundStyle(Theme.amber)
    }
}

extension EnvironmentValues {
    /// The agent's colour in a chat with that one agent, washed over the person's own bubbles as on the computer.
    @Entry var mineWash: Color?
}

/// The person's own message, in its bubble at the right.
struct Mine: View {
    @Environment(\.mineWash) private var wash
    let text: String
    var quoted: String?
    var sign: String?

    var body: some View {
        VStack(alignment: .trailing, spacing: 5) {
            if let quoted { Quoted(text: quoted) }
            Text(text).font(.body).lineSpacing(2)
        }
        .padding(.horizontal, 15).padding(.vertical, 9)
        .background(wash?.opacity(0.22) ?? .clear, in: RoundedRectangle(cornerRadius: 20))
        .background(wash == nil ? Theme.soft : Theme.card, in: RoundedRectangle(cornerRadius: 20))
        .foregroundStyle(Theme.ink)
        .overlay(alignment: .topTrailing) { SignBadge(sign: sign).offset(x: 6, y: -13) }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, 60)
    }
}

/// Who says it. The face opens the card.
private struct Said: View {
    @Environment(Here.self) private var here
    let who: Party
    let name: String
    let time: Date?
    let working: Bool

    var body: some View {
        HStack(spacing: 8) {
            if who.kind == "agent" {
                FaceButton(id: who.id, size: 24, state: working ? .working : .idle)
            } else {
                Button { here.show(.person(who.id)) } label: {
                    PersonMark(id: who.id, name: name, size: 24).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(Shrink()).frame(width: 24)
                .accessibilityLabel(name).accessibilityHint("Opens the card")
            }
            // the time shows when the chat is pulled to the left; VoiceOver says it with the name
            Text(name).font(.subheadline.weight(.semibold))
                .accessibilityLabel(time.map { "\(name), \(When.time($0))" } ?? name)
        }
        .foregroundStyle(Theme.ink)
        // the face is larger to a finger than to the eye
        .frame(height: 24)
    }
}

private struct Quoted: View {
    let text: String

    var body: some View {
        Text(verbatim: text).font(.footnote).foregroundStyle(Theme.ink3).lineLimit(1)
            .padding(.leading, 8)
            .overlay(alignment: .leading) { Rectangle().fill(Theme.ink3.opacity(0.3)).frame(width: 2) }
    }
}

private struct Ends: View {
    let endings: [Ending]
    init(_ endings: [Ending]) { self.endings = endings }

    var body: some View {
        ForEach(endings.indices, id: \.self) { EndingView(ending: endings[$0]).padding(.top, 2) }
    }
}
