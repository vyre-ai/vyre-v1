import SwiftUI
import VyreKit

/// The cards of one chat: what was pressed in them, and what was answered here before the server said so.
@MainActor @Observable
final class Cards {
    var picked: [String: Set<String>] = [:]
    /// Answered from this phone. It folds away at once and comes back only if the answer was not taken.
    var gone: Set<String> = []
    /// The plan "Change it" was pressed on: the next words in the box say what should be different.
    var changing: String?
    /// The server's words when an answer did not go.
    var trouble: String?
    /// Yes and no answers given here, each kept as one line. The server writes nothing in the chat for them.
    var facts: [Fact] = []

    struct Fact: Identifiable {
        let id: String
        let answered: Answered
        let at = Date()
    }

    func send(_ id: String, _ call: String, _ input: JSON, _ session: Session, model: AppModel, then: (@MainActor () -> Void)? = nil) {
        guard !gone.contains(id) else { return }
        gone.insert(id)
        trouble = nil
        Task {
            do {
                try await session.ask(call, input)
                then?()
                await session.lookAgain("tasks.needs_you", "engine.work.view")
            } catch {
                gone.remove(id)
                trouble = AppModel.words(error)
                model.said = AppModel.words(error)
            }
        }
    }
}

/// One thing that waits, as the card above the box draws it.
enum Waits: Identifiable {
    case asked(Waiting)
    /// A yes or no before an agent does something.
    case approval(Ask)
    /// Something this app has no card for yet. It is shown, never left out.
    case other(id: String, title: String, summary: String)

    var id: String {
        switch self {
        case .asked(let one): one.id
        case .approval(let ask): ask.id
        case .other(let id, _, _): id
        }
    }

    /// The questions and plans of the messages, then what only "Needs you" knows of.
    static func all(_ rows: [Chat.Row], needs: JSON, thread: String) -> [Waits] {
        let blocks = Set(rows.flatMap { row -> [String] in
            guard case .saved(let message) = row else { return [] }
            return (message.blocks ?? []).map(\.id)
        })
        let rest = needs["items"].list.compactMap { item -> Waits? in
            let task = item["task"]
            guard item["yourTurn"].isTrue, !task["id"].text.isEmpty,
                  task["threadId"].text == thread || task["askThreadId"].text == thread
                    // a yes or no an agent asked for while working in this chat has its own thread, and says where it came from
                    || (task["kind"].text == "approve" && task["workingNotes"]["thread.origin"].text == thread),
                  !task["blocks"].list.contains(where: { blocks.contains($0["data"]["blockId"].text) })
            else { return nil }
            if let ask = Ask(task), !ask.isPlan { return .approval(ask) }
            return .other(id: task["id"].text, title: Ask.oneLine(task["title"].text), summary: Ask.oneLine(task["summary"].text))
        }
        return Waiting.open(rows).map(Waits.asked) + rest
    }
}

/// The oldest thing that waits, grown out of the message box.
struct WaitingDock: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var still
    let waits: [Waits]
    let cards: Cards
    let session: Session
    /// Who is in the chat: one of them is named on a card that does not say who asks.
    let agents: [String]
    /// The message box can take the answer, so the card needs no field of its own.
    let boxAnswers: Bool
    let review: (Ask) -> Void
    /// The card in view. One that is gone gives its place to the first.
    @State private var open: String?

    var body: some View {
        let at = waits.firstIndex { $0.id == open } ?? 0
        let shown = waits.indices.contains(at) ? waits[at] : nil
        let pager = Pager(at: at, count: waits.count) { by in open = waits[(at + by + waits.count) % waits.count].id }
        VStack(spacing: 6) {
            if let trouble = cards.trouble {
                Text(trouble).font(.footnote).foregroundStyle(Theme.amber).multilineTextAlignment(.center).padding(.horizontal, 20)
            }
            if let shown {
                card(shown)
                    .environment(\.pager, pager)
                    .id(shown.id)
                    .transition(still ? .opacity : .asymmetric(
                        insertion: .scale(scale: 0.86, anchor: .bottom).combined(with: .offset(y: 30)).combined(with: .opacity),
                        removal: .scale(scale: 0.9, anchor: .bottom).combined(with: .offset(y: 40)).combined(with: .opacity)))
            }
        }
        .animation(still ? .easeInOut(duration: 0.15) : .spring(duration: 0.38, bounce: 0.18), value: shown?.id)
        // a small tap in the hand when a card comes, and another when it is answered
        .sensoryFeedback(.impact(weight: .light), trigger: shown?.id) { _, new in new != nil }
        .sensoryFeedback(.success, trigger: cards.gone.count) { old, new in new > old }
        .onChange(of: shown?.id) { _, id in
            if id != nil { AccessibilityNotification.Announcement("An agent waits for you").post() }
        }
    }

    @ViewBuilder private func card(_ one: Waits) -> some View {
        switch one {
        case .asked(let waiting):
            switch waiting.what {
            case .question(let question): question_(question, waiting)
            case .plan(let plan): plan_(plan, waiting)
            }
        case .approval(let ask): approval(ask)
        case .other(_, let title, let summary):
            CardShell(who: agents.first, icon: "bell.fill") {
                CardTitle(title)
                if !summary.isEmpty, summary != title { CardNote(summary) }
                CardNote("This phone can not answer this yet. Open it on your computer.")
            } buttons: { _ in EmptyView() }
        }
    }

    private func question_(_ question: Asking, _ waiting: Waiting) -> some View {
        let picked = cards.picked[question.id] ?? []
        return CardShell(who: waiting.author.kind == "agent" ? waiting.author.id : agents.first, icon: "questionmark") {
            CardTitle(question.prompt)
            if question.onComputer {
                CardNote("This is done on a computer. Open the chat there.")
            } else if !question.options.isEmpty {
                VStack(spacing: 2) {
                    ForEach(question.options) { option in
                        ChoiceRow(option: option, on: picked.contains(option.id), several: question.several) { press(option.id, question) }
                    }
                }
                .padding(.horizontal, -8)
            }
        } buttons: { _ in
            if !question.onComputer {
                if question.words, !boxAnswers { OwnWords(question: question, picked: picked, cards: cards, session: session) }
                if question.several {
                    Button(Waiting.send(picked.count)) {
                        if let answer = question.answer(picked, "") { give(question, answer) }
                    }
                    .buttonStyle(CardButton(go: true))
                    .disabled(picked.isEmpty).opacity(picked.isEmpty ? 0.4 : 1)
                }
            }
        }
    }

    /// One press is the answer where one is asked for.
    private func press(_ key: String, _ question: Asking) {
        if question.several {
            cards.picked[question.id, default: []].formSymmetricDifference([key])
            return
        }
        guard cards.picked[question.id] == nil, let answer = question.answer([key], "") else { return }
        cards.picked[question.id] = [key]
        Task {
            // the pressed row is seen before the card folds
            try? await Task.sleep(for: .milliseconds(still ? 0 : 280))
            give(question, answer)
            cards.picked[question.id] = nil
        }
    }

    private func give(_ question: Asking, _ answer: JSON) {
        cards.send(question.id, "chat.answer_block", .object(["threadId": .string(question.threadId), "blockId": .string(question.id), "answer": answer]), session, model: model)
    }

    private func plan_(_ plan: Plan, _ waiting: Waiting) -> some View {
        let input = JSON.object(["threadId": .string(plan.threadId), "planId": .string(plan.id)])
        return CardShell(who: waiting.author.kind == "agent" ? waiting.author.id : agents.first, icon: "list.number") {
            CardTitle(plan.title.nonEmpty ?? "A plan")
            PlanSteps(plan: plan)
            if let file = plan.file { FileTile(file: file) }
        } buttons: { _ in
            HStack(spacing: 8) {
                Button("Change it") {
                    let words = (model.drafts[plan.threadId] ?? "").trimmed
                    if !words.isEmpty {
                        model.drafts[plan.threadId] = ""
                        cards.send(waiting.id, "chat.plan.reject", .object(["threadId": .string(plan.threadId), "planId": .string(plan.id), "note": .string(words)]), session, model: model)
                    } else if boxAnswers {
                        cards.changing = plan.id
                    } else {
                        cards.send(waiting.id, "chat.plan.reject", input, session, model: model)
                    }
                }
                .buttonStyle(CardButton(go: false))
                Button { cards.send(waiting.id, "chat.approve_plan", input, session, model: model) } label: {
                    ViewThatFits { Label("Go ahead", systemImage: "list.number"); Text("Go ahead") }
                }
                .buttonStyle(CardButton(go: true))
            }
        }
    }

    private func approval(_ ask: Ask) -> some View {
        let card = ask.card { model.names[$0] }
        return CardShell(who: agents.first, icon: ask.icon) {
            CardTitle(ask.question)
            if !card.summary.isEmpty { CardNote(card.summary) }
            ForEach(Array(card.notes.enumerated()), id: \.offset) { _, note in CardNote(note) }
            if !card.facts.isEmpty { FactBox(facts: card.facts) }
            if !card.body.isEmpty {
                // exactly the letters that would be sent, never drawn as formatting
                Text(verbatim: card.body).font(.subheadline)
                    .frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
                    .padding(14).background(Theme.soft, in: RoundedRectangle(cornerRadius: 18))
            }
            if !ask.why.isEmpty { Text(verbatim: ask.why).font(.footnote).foregroundStyle(Theme.ink3).fixedSize(horizontal: false, vertical: true) }
        } buttons: { cut in
            HStack(spacing: 8) {
                Button(ask.no) { decide(ask, allow: false) }.buttonStyle(CardButton(go: false))
                // a yes is offered here only when every word it covers is on this card
                if card.canAllow && !cut {
                    Button { decide(ask, allow: true) } label: { ViewThatFits { Label(ask.yes, systemImage: ask.icon); Text(ask.yes) } }.buttonStyle(CardButton(go: true))
                } else {
                    Button(card.canAllow ? "Read to the end" : "Review") { review(ask) }.buttonStyle(CardButton(go: true))
                }
            }
        }
    }

    private func decide(_ ask: Ask, allow: Bool) {
        guard !cards.gone.contains(ask.id) else { return }
        cards.gone.insert(ask.id)
        cards.trouble = nil
        Task {
            if let words = await Asks.answer(ask, allow: allow, session) {
                cards.gone.remove(ask.id)
                cards.trouble = words
            } else {
                cards.facts.append(Cards.Fact(id: ask.id, answered: Answered(yes: allow, said: allow ? "Allowed" : "Denied", about: ask.title)))
            }
            await session.lookAgain("tasks.needs_you", "engine.work.view")
        }
    }
}

extension Ask {
    var icon: String {
        if cap.hasPrefix("mail.") { return "envelope.fill" }
        if cap.contains("sms") || cap.hasPrefix("chat.message") { return "message.fill" }
        if cap.contains("terminal") { return "terminal.fill" }
        if cap.contains("pay") || cap.contains("money") { return "creditcard.fill" }
        return "hand.raised.fill"
    }
}

/// Where the card in view stands among those that wait.
private struct Pager {
    let at: Int
    let count: Int
    let go: (Int) -> Void
}

private extension EnvironmentValues {
    @Entry var pager: Pager?
}

/// The one white card: who asks, what, and the buttons right there. A long one scrolls above its buttons.
private struct CardShell<Content: View, Buttons: View>: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var letters
    let who: String?
    let icon: String
    @Environment(\.pager) private var pager
    @ViewBuilder var content: Content
    /// True when the card could not show all of its words at once.
    @ViewBuilder var buttons: (_ cut: Bool) -> Buttons
    @State private var height: CGFloat?
    @State private var limit: CGFloat = 320

    var body: some View {
        let cut = (height ?? 0) > limit + 1
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                if let who {
                    AgentFace(id: who, size: 36, state: .needs).accessibilityHidden(true)
                    Text(verbatim: model.name(Party(kind: "agent", id: who))).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink2)
                }
                Spacer(minLength: 0)
                if let pager, pager.count > 1 {
                    HStack(spacing: 0) {
                        Button { pager.go(-1) } label: { Image(systemName: "chevron.left").frame(width: 34, height: 34).contentShape(Rectangle()) }
                            .accessibilityLabel("Previous request")
                        Text("\(pager.at + 1) of \(pager.count)").monospacedDigit()
                        Button { pager.go(1) } label: { Image(systemName: "chevron.right").frame(width: 34, height: 34).contentShape(Rectangle()) }
                            .accessibilityLabel("Next request")
                    }
                    .font(.footnote.weight(.semibold)).foregroundStyle(Theme.ink3).buttonStyle(.plain)
                }
                Image(systemName: icon).font(.footnote.weight(.bold)).foregroundStyle(Theme.ink2)
                    .frame(width: 30, height: 30).background(Theme.soft, in: Circle()).accessibilityHidden(true)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 10) { content }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(height: min(height ?? limit, limit))
            buttons(cut)
        }
        .foregroundStyle(Theme.ink)
        .padding(18)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 30))
        .overlay(RoundedRectangle(cornerRadius: 30).stroke(Theme.ink.opacity(0.06)))
        .shadow(color: .black.opacity(0.12), radius: 18, y: 8)
        .padding(.horizontal, 12).padding(.top, 6)
        // never more than the upper part of the screen: the chat above stays in view
        .onAppear { limit = max(150, UIScreen.main.bounds.height * (letters.isAccessibilitySize ? 0.22 : 0.36)) }
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("waiting-card")
    }
}

private struct CardTitle: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(verbatim: text).font(.title3.bold()).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading).accessibilityAddTraits(.isHeader)
    }
}

private struct CardNote: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(verbatim: text).font(.subheadline).foregroundStyle(Theme.ink2).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct ChoiceRow: View {
    let option: Asking.Option
    let on: Bool
    let several: Bool
    let press: () -> Void

    var body: some View {
        Button(action: press) {
            HStack(spacing: 12) {
                if several {
                    Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.title2)
                        .foregroundStyle(on ? Theme.ink : Theme.ink3).contentTransition(.symbolEffect(.replace)).accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: option.label).font(.body.weight(.semibold))
                    if !option.detail.isEmpty { Text(verbatim: option.detail).font(.footnote).foregroundStyle(Theme.ink3) }
                }
                .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .frame(minHeight: 48)
            .background(on && !several ? Theme.soft : .clear, in: RoundedRectangle(cornerRadius: 16))
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPress())
        .foregroundStyle(Theme.ink)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityHint(several ? "" : "Answers with this")
    }
}

/// Where the message box can not take the answer: more people read this chat, or more than one thing waits.
private struct OwnWords: View {
    @Environment(AppModel.self) private var model
    let question: Asking
    let picked: Set<String>
    let cards: Cards
    let session: Session
    @State private var typed = ""

    var body: some View {
        HStack(alignment: .bottom, spacing: 6) {
            TextField(question.options.isEmpty ? "Your answer" : "Something else", text: $typed, axis: .vertical)
                .lineLimit(1...4).padding(.horizontal, 14).padding(.vertical, 12)
                .background(Theme.soft, in: RoundedRectangle(cornerRadius: 18))
            if !typed.trimmed.isEmpty {
                RoundAct(symbol: "arrow.up", name: "Answer") {
                    guard let answer = question.answer(picked, typed) else { return }
                    cards.send(question.id, "chat.answer_block", .object(["threadId": .string(question.threadId), "blockId": .string(question.id), "answer": answer]), session, model: model)
                }
            }
        }
    }
}

struct PlanSteps: View {
    let plan: Plan

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            ForEach(plan.steps.indices, id: \.self) { at in
                HStack(alignment: .firstTextBaseline, spacing: 11) {
                    Text("\(at + 1)").font(.caption.bold()).monospacedDigit().foregroundStyle(Theme.ink2)
                        .frame(minWidth: 22, minHeight: 22).background(Theme.soft, in: Circle())
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: plan.steps[at].text)
                        if !plan.steps[at].detail.isEmpty { Text(verbatim: plan.steps[at].detail).font(.footnote).foregroundStyle(Theme.ink3) }
                    }
                }
                .font(.subheadline).fixedSize(horizontal: false, vertical: true).accessibilityElement(children: .combine)
            }
        }
    }
}

private struct FactBox: View {
    let facts: [Ask.Fact]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(facts.enumerated()), id: \.offset) { index, fact in
                if index > 0 { Divider() }
                HStack(alignment: .firstTextBaseline, spacing: 16) {
                    Text(fact.label).foregroundStyle(Theme.ink3)
                    Spacer(minLength: 0)
                    Text(verbatim: fact.value).multilineTextAlignment(.trailing)
                }
                .font(.subheadline).padding(.vertical, 9).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 14).background(Theme.soft, in: RoundedRectangle(cornerRadius: 18))
    }
}

/// The grey button stands left and is as wide as its word; the black one takes the rest.
struct CardButton: ButtonStyle {
    let go: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.body.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
            .padding(.horizontal, go ? 16 : 22)
            .frame(maxWidth: go ? .infinity : nil).frame(minHeight: 50)
            .foregroundStyle(go ? Theme.actInk : Theme.ink)
            .background(go ? Theme.act : Theme.soft, in: Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
    }
}

/// Where something was asked: one line once it is answered. A press opens what was asked.
struct AnsweredLine: View {
    let answered: Answered
    var time: Date?
    var plan: Plan?
    @State private var open = false
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { withAnimation(still ? nil : .snappy) { open.toggle() } } label: {
                HStack(spacing: 8) {
                    Image(systemName: answered.yes ? "checkmark" : "xmark").font(.caption2.bold()).foregroundStyle(Theme.ink2)
                        .frame(width: 20, height: 20).background(Theme.soft, in: Circle()).accessibilityHidden(true)
                    (Text(verbatim: answered.said).fontWeight(.semibold).foregroundStyle(Theme.ink)
                        + Text(verbatim: answered.about.isEmpty ? "" : "  " + answered.about).foregroundStyle(Theme.ink3))
                        .lineLimit(open ? nil : 1).multilineTextAlignment(.leading)
                    Spacer(minLength: 6)
                    if let time { Text(When.time(time)).font(.footnote).foregroundStyle(Theme.ink3) }
                }
                .font(.subheadline).frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open, let plan { PlanSteps(plan: plan).padding(.leading, 28).padding(.bottom, 8).transition(.opacity) }
        }
        .accessibilityElement(children: .contain)
    }
}
