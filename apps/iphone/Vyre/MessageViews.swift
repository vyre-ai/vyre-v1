import SwiftUI
import VyreKit

struct MessageRow: View {
    @Environment(AppModel.self) private var model
    let item: ChatItem
    let myId: String
    let speaker: Speaker
    let session: Session
    @State private var notSigned = false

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
            Text(message.body).font(.footnote).foregroundStyle(Theme.ink3).multilineTextAlignment(.center)
        } else if message.author.id == myId {
            VStack(alignment: .trailing, spacing: 4) {
                Mine(text: message.body, quoted: item.quoted, files: message.attachments?.count ?? 0, sign: sign)
                    .onTapGesture(count: 2) { give(Sign.heart, message) }
                    .contextMenu { actions(message) }
                    .modifier(SlideToReply { reply(message) })
                if notSigned { SignFailed() }
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        } else if !message.body.isEmpty || !(message.attachments ?? []).isEmpty {
            // A turn that only did things saves a message with no words: there is nothing to show or copy.
            VStack(alignment: .leading, spacing: 5) {
                Said(who: message.author, name: model.name(message.author), time: When.date(message.createdAt), working: false)
                if let quoted = item.quoted { Quoted(text: quoted) }
                MarkdownText(text: message.body)
                Files(count: message.attachments?.count ?? 0)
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

    private func writing(_ turn: Turn) -> some View {
        let who = Party(kind: "agent", id: turn.agentId)
        return VStack(alignment: .leading, spacing: 5) {
            Said(who: who, name: model.name(who), time: nil, working: !turn.ended)
            if turn.text.isEmpty {
                Thinking(name: model.name(who))
            } else {
                MarkdownText(text: turn.text)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func actions(_ message: Message) -> some View {
        let sign = Sign.mine(message, myId)
        ControlGroup {
            Button("Heart", systemImage: sign == Sign.heart ? "heart.fill" : "heart") { give(Sign.heart, message) }
            Button("Nod", systemImage: sign == Sign.nod ? "hand.thumbsup.fill" : "hand.thumbsup") { give(Sign.nod, message) }
        }
        .controlGroupStyle(.compactMenu)
        Button("Reply", systemImage: "arrowshape.turn.up.left") { reply(message) }
        Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = message.body }
        if message.author.id != myId {
            Button("Read aloud", systemImage: "speaker.wave.2") { speaker.toggle(message.messageId, message.body) }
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

/// The person's own message, in its bubble at the right.
private struct Mine: View {
    let text: String
    var quoted: String?
    var files = 0
    var sign: String?

    var body: some View {
        VStack(alignment: .trailing, spacing: 5) {
            if let quoted { Quoted(text: quoted) }
            Text(text).font(.body).lineSpacing(2)
            Files(count: files)
        }
        .padding(.horizontal, 15).padding(.vertical, 9)
        .background(Theme.soft, in: RoundedRectangle(cornerRadius: 20))
        .foregroundStyle(Theme.ink)
        .overlay(alignment: .topTrailing) { SignBadge(sign: sign).offset(x: 6, y: -13) }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, 60)
    }
}

private struct Said: View {
    let who: Party
    let name: String
    let time: Date?
    let working: Bool

    var body: some View {
        HStack(spacing: 8) {
            if who.kind == "agent" {
                AgentFace(id: who.id, size: 24, state: working ? .working : .idle)
            } else {
                Text(ChatListView.initials(name)).font(.caption2.weight(.semibold))
                    .frame(width: 24, height: 24).background(Theme.soft, in: Circle())
            }
            Text(name).font(.subheadline.weight(.semibold))
            if let time { Text(When.time(time)).font(.footnote).foregroundStyle(Theme.ink3) }
        }
        .foregroundStyle(Theme.ink)
        .accessibilityElement(children: .combine)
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

private struct Files: View {
    let count: Int

    var body: some View {
        if count > 0 {
            Label(count == 1 ? "1 file" : "\(count) files", systemImage: "paperclip")
                .font(.footnote).foregroundStyle(Theme.ink3)
        }
    }
}

/// Three dots, as the design shows thinking.
private struct Thinking: View {
    let name: String
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        TimelineView(.animation(paused: still)) { context in
            let time = context.date.timeIntervalSinceReferenceDate
            HStack(spacing: 5) {
                ForEach(0..<3, id: \.self) { dot in
                    let wave = sin((time - Double(dot) / 3) * .pi)
                    Circle().fill(Theme.ink3).frame(width: 6, height: 6).opacity(still ? 1 : 0.25 + 0.75 * abs(wave))
                }
            }
        }
        .frame(height: 25)
        .accessibilityElement()
        .accessibilityLabel("\(name) is thinking")
    }
}

private struct UnsentRow: View {
    let item: Unsent
    let session: Session
    @State private var failed = false

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            Mine(text: item.body).opacity(0.6)
            switch item.state {
            case .waiting:
                Image(systemName: "clock").font(.footnote).foregroundStyle(Theme.ink3).accessibilityLabel("Not sent yet")
            case .held(let why):
                Label(failed ? "That did not work. Try again." : Self.words(why), systemImage: "exclamationmark.circle")
                    .font(.footnote).foregroundStyle(Theme.amber).multilineTextAlignment(.trailing)
                HStack(spacing: 20) {
                    Button("Delete", role: .destructive) { run { _ = try await session.discard(item.id) } }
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

/// Copy, read aloud and the heart as quiet icons, 44 points to press.
private struct Acts: View {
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
