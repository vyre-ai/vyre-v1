import SwiftUI
import VyreKit

/// A terminal, read along. "Take the keyboard" stops the agent's typing until it is given back.
struct TerminalPage: View {
    @Environment(Here.self) private var here
    let id: String

    var body: some View {
        TerminalView(typist: Typist(id: id, session: here.session)).id(id)
    }
}

private struct TerminalView: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @Environment(\.scenePhase) private var phase
    @State var typist: Typist
    @State private var terminals = Answer("terminal.list", ["limit": 100])
    @State private var asking = false

    var body: some View {
        let all = terminals.json["terminals"].list.filter { $0["state"].text != "exited" }
        let this = all.first { $0["terminalId"].text == typist.id } ?? .null
        let agent = this["agentId"].text.isEmpty ? "" : model.name(Party(kind: "agent", id: this["agentId"].text))
        ScreenText(screen: typist.screen, cursor: typist.holds)
            .overlay {
                if typist.screen == .null, let trouble = typist.trouble { Text(trouble).font(.subheadline).foregroundStyle(Theme.ink3).padding(30) }
            }
            .background(KeyCatcher(typist: typist).frame(width: 1, height: 1).accessibilityHidden(true))
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if typist.holds {
                    KeyRow(typist: typist, hidden: typist.screen["hidden"].isTrue)
                } else {
                    TakeBar(words: Self.words(this, agent, model), asking: asking, take: take)
                }
            }
            .background(Theme.floor.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 0) {
                        Text(verbatim: this["name"].text.nonEmpty ?? "Terminal").font(.headline)
                        Text(verbatim: [computer(this), agent.isEmpty ? "" : "\(agent) works here"].filter { !$0.isEmpty }.joined(separator: ", ")).font(.caption).foregroundStyle(Theme.ink3)
                    }
                    .lineLimit(1)
                    .accessibilityElement(children: .combine)
                }
                if all.count > 1 {
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu("Other terminals", systemImage: "line.3.horizontal") {
                            ForEach(all.filter { $0 != this }, id: \.["terminalId"].text) { one in
                                Button { swap(one["terminalId"].text) } label: { Text(verbatim: "\(one["name"].text), \(computer(one))") }
                            }
                        }
                    }
                }
            }
            .task { await typist.watch() }
            .follows(here.session, terminals, every: 5)
            // nobody holds a keyboard they do not see
            .onDisappear { Task { await typist.giveBack() } }
            .onChange(of: phase) { _, now in if now == .background { Task { await typist.giveBack() } } }
    }

    static func words(_ this: JSON, _ agent: String, _ model: AppModel) -> String {
        if let who = this["heldBy"].text.nonEmpty { return "\(model.name(Party(kind: "person", id: who))) has the keyboard." }
        if agent.isEmpty { return "Nobody is typing here." }
        return this["state"].text == "running" ? "\(agent) is typing here." : "\(agent) may type here."
    }

    private func computer(_ one: JSON) -> String {
        let id = one["host"].text == "device" ? "device:" + one["deviceId"].text : "space"
        return here.machines.json["machines"].list.first { $0["machineId"].text == id }?.machineName ?? one["hostTitle"].text
    }

    private func swap(_ id: String) {
        guard !here.path.isEmpty else { return }
        here.path[here.path.count - 1] = .terminal(id)
    }

    private func take() {
        asking = true
        Task {
            defer { asking = false }
            do { try await typist.take() } catch { model.said = AppModel.words(error) }
        }
    }
}

private struct TakeBar: View {
    let words: String
    let asking: Bool
    let take: () -> Void

    var body: some View {
        ViewThatFits {
            HStack(spacing: 12) {
                Text(verbatim: words).font(.subheadline).foregroundStyle(Theme.ink2)
                Spacer(minLength: 0)
                button.fixedSize()
            }
            VStack(spacing: 10) {
                Text(verbatim: words).font(.subheadline).foregroundStyle(Theme.ink2)
                button
            }
        }
        .padding(.leading, 20).padding(.trailing, 8).padding(.vertical, 8)
        .glass(RoundedRectangle(cornerRadius: 32))
        .padding(.horizontal, 12).padding(.bottom, 8)
    }

    private var button: some View {
        Button("Take the keyboard", action: take).buttonStyle(Wide()).disabled(asking)
    }
}

/// The keys a phone's keyboard does not have, and the way to give it back.
private struct KeyRow: View {
    let typist: Typist
    let hidden: Bool

    private let keys: [(String, String, String)] = [
        ("esc", "Escape", "Escape"), ("tab", "Tab", "Tab"), ("ctrl", "", "Control"), ("\u{2191}", "Up", "Up"), ("\u{2193}", "Down", "Down"),
        ("\u{2190}", "Left", "Left"), ("\u{2192}", "Right", "Right"), ("|", "|", "Bar"), ("/", "/", "Slash"), ("-", "-", "Dash"),
    ]

    var body: some View {
        VStack(spacing: 4) {
            HStack {
                Text(hidden ? "It asks for something secret. What you type is not shown." : "You have the keyboard.").font(.footnote).foregroundStyle(Theme.ink3)
                Spacer(minLength: 8)
                Button("Give it back") { Task { await typist.giveBack() } }.buttonStyle(Quiet()).font(.subheadline.weight(.semibold))
            }
            .padding(.horizontal, 16)
            HStack(spacing: 5) {
                ForEach(keys, id: \.0) { face, key, name in
                    let on = key.isEmpty && typist.control
                    Button { press(key) } label: {
                        Text(verbatim: face).font(.system(size: 15, weight: .medium)).lineLimit(1).minimumScaleFactor(0.7)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .foregroundStyle(on ? Theme.actInk : Theme.ink)
                            .background(on ? Theme.act : Theme.card, in: RoundedRectangle(cornerRadius: 9))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(Shrink()).accessibilityLabel(name).accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(.horizontal, 6).padding(.bottom, 6)
        }
        .padding(.top, 2)
        .background(Theme.soft)
    }

    private func press(_ key: String) {
        switch key {
        case "": typist.control.toggle()
        case "|", "/", "-": typist.type(key)
        default: typist.press(key)
        }
    }
}

/// The letters of the screen, in their colours. A terminal is wider than a phone, so its long lines go on in the next one.
private struct ScreenText: View {
    let screen: JSON
    let cursor: Bool

    var body: some View {
        ScrollView {
            Text(Self.painted(screen, cursor: cursor))
                .font(.system(size: 13, design: .monospaced)).lineSpacing(4)
                .foregroundStyle(Theme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 16).padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .topLeading)
        }
        .defaultScrollAnchor(.topLeading, for: .alignment)
        .defaultScrollAnchor(.bottomLeading, for: .initialOffset)
        .defaultScrollAnchor(.bottomLeading, for: .sizeChanges)
        .accessibilityLabel("The screen of the terminal")
    }

    static func painted(_ screen: JSON, cursor: Bool) -> AttributedString {
        var lines = TerminalText.lines(screen["text"].text)
        let here = screen["cursor"]
        // the newest rows are the screen; the cursor counts from its top
        let row = here["y"].number.map { max(0, lines.count - max(screen["rows"].count, 1)) + Int($0) }
        while let last = lines.last, last.allSatisfy({ $0.text.allSatisfy(\.isWhitespace) }), lines.count - 1 != row { lines.removeLast() }
        var all = AttributedString()
        for (at, line) in lines.enumerated() {
            var words = AttributedString()
            for run in TerminalText.trimmed(line) { words += paint(run) }
            if cursor, at == row { mark(&words, here["x"].count) }
            all += words
            if at < lines.count - 1 { all += AttributedString("\n") }
        }
        return all
    }

    private static func mark(_ line: inout AttributedString, _ column: Int) {
        let missing = column + 1 - line.characters.count
        if missing > 0 { line += AttributedString(String(repeating: " ", count: missing)) }
        let from = line.index(line.startIndex, offsetByCharacters: column)
        let to = line.index(afterCharacter: from)
        line[from..<to].backgroundColor = Theme.ink
        line[from..<to].foregroundColor = Theme.floor
    }

    private static func paint(_ run: TerminalText.Run) -> AttributedString {
        var words = AttributedString(run.text)
        let look = run.look
        if look.bold { words.inlinePresentationIntent = .stronglyEmphasized }
        let ink = look.exact.map { Theme.color(UInt32($0), UInt32($0)) } ?? look.ink.map { sixteen[$0] } ?? Theme.ink
        if look.turned {
            words.backgroundColor = ink
            words.foregroundColor = Theme.floor
        } else {
            words.foregroundColor = look.dim ? Theme.ink3 : ink
        }
        return words
    }

    /// The colours of a terminal, dark enough on white and light enough on black.
    private static let sixteen: [Color] = {
        let half: [(UInt32, UInt32)] = [
            (0x0D0D0D, 0x8B8B93), (0xB3261E, 0xFF7B72), (0x1F7A3A, 0x6FD18A), (0x8A6100, 0xE8C15A),
            (0x1D5FBF, 0x79B8FF), (0x8A3FA0, 0xD2A8FF), (0x0F7480, 0x6FD3DE), (0x5D5D5D, 0xE4E4E8),
        ]
        return (half + half).map { Theme.color($0.0, $0.1) }
    }()
}
