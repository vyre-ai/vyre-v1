import SwiftUI
import VyreKit

struct ChatView: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let session: Session
    let account: Account
    let row: ChatRow
    @State private var chat: Chat?
    @State private var speaker = Speaker()
    /// What "Needs you" holds, asked again with every word from the server.
    @State private var needs = Answer("tasks.needs_you", .object(["limit": .number(50)]))
    /// Who works here and who waits.
    @State private var work: Answer?
    @State private var cards = Cards()
    @State private var reviewing: Ask?
    @State private var addingAgent = false
    /// From here on the messages are always drawn. It stays the same while the chat is open, so no message jumps from one part to the other.
    @State private var firstDrawn: String?
    /// The message somebody came for, marked for a moment.
    @State private var marked: String?
    /// The first message of a day somebody went to, until they scroll on.
    @State private var wentTo: String?
    @State private var going = false
    @State private var picking = false
    @State private var picked: Date?
    @State private var held = HeldDate()
    @State private var pull = TimePull()

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                let (before, newest) = parted
                let (answers, last) = answered(before + newest)
                VStack(spacing: 20) {
                    // not lazy: a lazy stack guesses the height of rows it has not drawn, and the view jumps as it learns them
                    if chat?.hasOlder == true {
                        ProgressView().onScrollVisibilityChange(threshold: 0.01) { there in if there { older(scroll) } }
                    }
                    ForEach(before) { line($0, after: answers[$0.id]) }
                    ForEach(newest) { line($0, after: answers[$0.id]) }
                    ForEach(last) { AnsweredLine(answered: $0.answered, time: $0.at) }
                    if let words = unread { NoAgent(words: words) { addingAgent = true } }
                    if !Opening.isPlace(row.threadId) { Helpers(threadId: row.threadId) }
                }
                .padding(.horizontal, TimeBehind.edge).padding(.vertical, 12)
                .environment(\.mineWash, wash)
                .contentShape(Rectangle())
                .gesture(SidewaysPan(toLeft: true, moved: { pull.pull($0) }, ended: { _ in pull.release() }))
            }
            .modifier(FollowTheEnd(sent: lastSent, away: marked ?? wentTo))
            .onScrollPhaseChange { _, phase in
                if phase == .interacting { wentTo = nil }
                if phase != .animating { held.moves(phase == .interacting || phase == .decelerating) }
            }
            .scrollDismissesKeyboard(.interactively)
            .task(id: here.place?.message) { await goToPlace(scroll) }
            .task(id: picked) { await goToDay(scroll) }
        }
        .overlay {
            if let chat, chat.rows.isEmpty {
                if chat.fresh {
                    Text("Say something to start.").foregroundStyle(Theme.ink3)
                } else {
                    ProgressView()
                }
            }
        }
        // under what stands at the top, and never over the box or the newest words
        .overlay(alignment: .top) {
            VStack(spacing: 0) {
                LineNote().padding(.top, 8)
                HeldDateButton(held: held, going: going) { picking = true }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            let waits = waits
            VStack(alignment: .leading, spacing: 0) {
                if waits.isEmpty {
                    ForEach(working) { ThinkingPill(turn: $0).padding(.horizontal, 12).transition(.opacity) }
                }
                WaitingDock(
                    waits: waits, cards: cards, session: session, agents: row.agents, boxAnswers: boxed(waits) != nil,
                    review: { reviewing = $0 })
                MessageBox(
                    session: session, row: row, writing: writing?.agentId,
                    opening: chat?.rows.isEmpty == false ? nil : here.startedWith[row.threadId], answering: boxed(waits), cards: cards)
            }
        }
        .sheet(item: $reviewing) { ask in
            AskSheet(asker: asker, ask: ask, card: ask.card { model.names[$0] }) { cards.trouble = await answer(ask, allow: $0) }
        }
        .sheet(isPresented: $addingAgent) { AddAgent(row: row) }
        .sheet(isPresented: $picking) { DayPicker(day: held.date ?? Date()) { picked = $0 } }
        .background(Theme.floor)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) { ChatBubble(row: row, turn: writing, stuck: asking).disabled(Opening.isPlace(row.threadId)) }
            ToolbarItem(placement: .topBarTrailing) { ChatMenu(row: row).id(row.threadId) }
        }
        .task(id: row.threadId) {
            for await next in await session.chat(row.threadId) {
                // a message that was taken away goes softly; what comes is there at once
                if let chat, chat.rows.count > next.rows.count { withAnimation(.snappy) { self.chat = next } } else { chat = next }
            }
        }
        .follows(session, needs)
        .task(id: row.threadId) {
            guard !Opening.isPlace(row.threadId) else { return }
            let next = Answer("engine.work.view", ["threadId": .string(row.threadId)])
            work = next
            await next.follow(session)
        }
        // a card comes with its message; what "Needs you" knows of it is asked at once too
        .task(id: chat?.rows.count) { await session.lookAgain("tasks.needs_you", "engine.work.view") }
        .onChange(of: chat?.fresh == true && chat?.rows.isEmpty == false) { _, there in
            if there, firstDrawn == nil { firstDrawn = rows.suffix(Self.drawn).first?.id }
        }
        .onChange(of: row.threadId) {
            firstDrawn = nil
            wentTo = nil
            picked = nil
            held = HeldDate()
            cards = Cards()
        }
        .task(id: newestSaved?.messageId) {
            // not marked read: it stays unread and is tried again with the next message
            if let message = newestSaved { try? await session.seen(message) }
        }
        .onDisappear { speaker.stop() }
    }

    /// The yes and no lines of this phone, each above the first message that came later, and those newer than all.
    private func answered(_ items: ArraySlice<ChatItem>) -> ([String: [Cards.Fact]], [Cards.Fact]) {
        let dates = items.map { item in if case .saved(let message) = item.row { When.date(message.createdAt) } else { Date?.none } }
        var above: [String: [Cards.Fact]] = [:]
        var last: [Cards.Fact] = []
        for (fact, place) in zip(cards.facts, ChatItem.places(cards.facts.map(\.at), among: dates)) {
            if place == items.count { last.append(fact) } else { above[items[items.startIndex + place].id, default: []].append(fact) }
        }
        return (above, last)
    }

    @ViewBuilder private func line(_ item: ChatItem, after earlier: [Cards.Fact]?) -> some View {
        ForEach(earlier ?? []) { AnsweredLine(answered: $0.answered, time: $0.at) }
        if item.silent {
            message(item)
        } else {
            // one piece with its line, so that going to a day shows the line too
            VStack(spacing: 20) {
                if let line = item.line { Text(line).font(.footnote).foregroundStyle(Theme.ink3) }
                message(item).modifier(TimeBehind(at: item.at, pull: pull))
            }
            .onScrollVisibilityChange(threshold: 0.01) { there in if let at = item.at { held.see(item.id, at, there) } }
            .onDisappear { if let at = item.at { held.see(item.id, at, false) } }
            .id(item.id)
        }
    }

    private func message(_ item: ChatItem) -> some View {
        MessageRow(item: item, myId: account.personId, speaker: speaker, session: session, stuck: stuck)
            .background { RoundedRectangle(cornerRadius: 14).fill(Theme.amber.opacity(0.16)).padding(-8).opacity(marked == item.id ? 1 : 0) }
            .transition(.asymmetric(insertion: .identity, removal: .scale(scale: 0.9, anchor: .trailing).combined(with: .opacity)))
    }

    /// The end of the chat is always drawn. A lazy list guesses the heights it has not drawn, and after a very long answer its guess put the end where nothing was.
    private var parted: (ArraySlice<ChatItem>, ArraySlice<ChatItem>) {
        let all = rows
        let at = all.firstIndex { $0.id == firstDrawn } ?? max(0, all.count - Self.drawn)
        return (all[..<at], all[at...])
    }

    private static let drawn = 12

    private var asker: String {
        let names = row.agents.compactMap { model.names[$0] }
        return names.count == 1 ? "\(names[0]) asks" : "Needs your yes"
    }

    /// What waits here and has not been answered from this phone.
    private var waits: [Waits] {
        Waits.all(chat?.rows ?? [], needs: needs.json, thread: row.threadId).filter { !cards.gone.contains($0.id) }
    }

    /// One agent and only you.
    private var solo: Bool { row.agents.count == 1 && row.others(model.me).isEmpty && row.kind != "channel" }

    private var wash: Color? {
        guard solo, let id = row.agents.first, let faces = model.faces else { return nil }
        return FaceColour.all[FaceRecipe(id: faces[id] ?? id).colour]?.body.color
    }

    private func boxed(_ waits: [Waits]) -> Waiting? {
        let asked = waits.compactMap { one -> Waiting? in if case .asked(let waiting) = one { waiting } else { nil } }
        return Waiting.box(asked, others: waits.count - asked.count, solo: solo)
    }

    /// The agents here that can not go on before a person did something, as the server says.
    private var stuck: [String] {
        (work?.json["rows"].list ?? []).filter { $0["kind"].text == "agent" && $0["state"].text == "needs_you" }.map(\.["agentId"].text)
            // one that writes again does not wait any more
            .filter { $0 != writing?.agentId }
    }

    /// For the name at the top: a card that waits says so there too, also before the server marks the agent.
    private var asking: [String] { stuck.isEmpty && !waits.isEmpty ? Array(row.agents.prefix(1)) : stuck }

    private var working: [Turn] {
        (chat?.rows ?? []).compactMap { item -> Turn? in if case .writing(let turn) = item, !turn.ended, !stuck.contains(turn.agentId) { turn } else { nil } }
    }

    private func answer(_ ask: Ask, allow: Bool) async -> String? {
        let words = await Asks.answer(ask, allow: allow, session)
        if words == nil {
            cards.gone.insert(ask.id)
            cards.facts.append(Cards.Fact(id: ask.id, answered: Answered(yes: allow, said: allow ? "Allowed" : "Denied", about: ask.title)))
        }
        await session.lookAgain("tasks.needs_you", "engine.work.view")
        return words
    }

    /// Said under the newest message of the person while nobody has written after it and no agent reads here.
    private var unread: String? {
        switch chat?.rows.last {
        case .saved(let message) where message.author.id == account.personId: Readers.line(row, model)
        case .unsent(let item) where item.state == .waiting: Readers.line(row, model)
        default: nil
        }
    }

    private var newestSaved: Message? {
        for item in (chat?.rows ?? []).reversed() {
            if case .saved(let message) = item { return message }
        }
        return nil
    }

    /// The newest message of the person that is still on its way.
    private var lastSent: String? {
        for item in (chat?.rows ?? []).reversed() {
            if case .unsent(let mine) = item { return mine.id }
        }
        return nil
    }

    /// The agent that is writing now, for the bubble at the top.
    private var writing: Turn? {
        for item in (chat?.rows ?? []).reversed() {
            if case .writing(let turn) = item, !turn.ended { return turn }
        }
        return nil
    }

    private var rows: [ChatItem] {
        ChatItem.list(chat, me: account.personId, carded: Set(waits.map(\.id)).union(cards.gone)) { model.names[$0] }
    }

    /// To the message somebody pressed in a search. It may be further back than what is on the phone.
    private func goToPlace(_ scroll: ScrollViewProxy) async {
        guard let place = here.place, place.chat == row.threadId else { return }
        while chat?.fresh != true, !Task.isCancelled { try? await Task.sleep(for: .seconds(0.1)) }
        for _ in 0..<40 {
            guard !has(place.message), chat?.hasOlder == true, !Task.isCancelled else { break }
            guard (try? await session.older(row.threadId)) != nil else { break }
            try? await Task.sleep(for: .seconds(0.05))
        }
        guard !Task.isCancelled else { return }
        // only at the end: this runs for as long as the place is set
        defer { if here.place?.message == place.message { here.place = nil } }
        guard has(place.message) else { return }
        withAnimation { marked = place.message }
        try? await Task.sleep(for: .seconds(0.1))
        withAnimation { scroll.scrollTo(place.message, anchor: .center) }
        AccessibilityNotification.LayoutChanged().post()
        try? await Task.sleep(for: .seconds(2.5))
        if marked == place.message { withAnimation(.easeOut(duration: 0.6)) { marked = nil } }
    }

    /// To the first message of a picked day, or the next one after it. Older messages are read back until the day is there.
    private func goToDay(_ scroll: ScrollViewProxy) async {
        guard let picked else { return }
        let start = Calendar.current.startOfDay(for: picked)
        going = true
        defer {
            going = false
            if !Task.isCancelled { self.picked = nil }
        }
        while let first = rows.first(where: { $0.at != nil })?.at, first >= start, chat?.hasOlder == true, !Task.isCancelled {
            let had = chat?.rows.first?.id
            do { try await session.older(row.threadId) } catch {
                if !Task.isCancelled { model.said = AppModel.words(error) }
                return
            }
            try? await Task.sleep(for: .seconds(0.05))
            // nothing came: asking on would never end
            if chat?.rows.first?.id == had { break }
        }
        let rows = rows
        guard !Task.isCancelled, let there = rows.first(where: { ($0.at ?? .distantPast) >= start }) ?? rows.last else { return }
        held.hide()
        wentTo = there.id
        try? await Task.sleep(for: .seconds(0.1))
        scroll.scrollTo(there.id, anchor: .top)
        AccessibilityNotification.LayoutChanged().post()
    }

    private func has(_ id: String) -> Bool { chat?.rows.contains { $0.id == id } ?? false }

    private func older(_ scroll: ScrollViewProxy) {
        guard let first = chat?.rows.first?.id else { return }
        Task {
            // without a line nothing older can be read; scrolling up again asks again
            try? await session.older(row.threadId)
            scroll.scrollTo(wentTo ?? first, anchor: .top)
        }
    }
}
