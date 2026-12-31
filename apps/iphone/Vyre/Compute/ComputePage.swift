import SwiftUI
import VyreKit

/// Every computer is a card, and what runs on it stands inside. A held job lifts and can be let go over another card.
struct ComputePage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var computers = Computers()
    @State private var frames = Frames()
    @State private var held: Held?
    @State private var shaking: String?
    @State private var open: Job?

    struct Held: Equatable {
        let job: Job
        var at: CGPoint
        var over: String?
    }

    var body: some View {
        let all = Self.order(here.machines.json["machines"].list)
        let jobs = computers.job(all)
        PlainPage(title: "Compute Manager") {
            if all.isEmpty { Calm(answer: here.machines, empty: "No computers yet.") }
            if held == nil, let advice = Computers.advice(all, jobs) { Advice(from: advice.from, job: advice.job, to: advice.to) { here.move([(advice.job, advice.to)], model) } }
            VStack(spacing: 12) {
                ForEach(all, id: \.["machineId"].text) { machine in
                    let id = machine["machineId"].text
                    ComputerCard(
                        machine: machine, jobs: jobs.filter { $0.shownOn == id }, frames: frames, held: held, shaking: shaking
                    ) { job in
                        // letting go of a held job is no press
                        if Date().timeIntervalSince(frames.held) > 0.4 { open = job }
                    }
                    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frames.cards[id] = $0 }
                }
            }
            .padding(.horizontal, 14).padding(.top, 8)
            .gesture(Lift(began: { lift($0, jobs) }, moved: { follow($0, all) }, ended: { letGo(all) }))
            if held == nil, !jobs.isEmpty {
                Text("Hold a job to move it. It moves when the answer it writes now is done.")
                    .font(.footnote).foregroundStyle(Theme.ink3).padding(.horizontal, 22).padding(.top, 16)
                let out = clearing(all, jobs)
                if let from = out.first?.job.shownOn, let name = all.first(where: { $0["machineId"].text == from })?.machineName {
                    Button("Move everything off \(name)") { here.move(out, model) }
                        .buttonStyle(Wide(go: false)).padding(.horizontal, 16).padding(.top, 12)
                }
            }
        }
        .scrollDisabled(held != nil)
        .overlay {
            if let held {
                GeometryReader { room in
                    let page = room.frame(in: .global)
                    JobRow(job: held.job).padding(.horizontal, 12).frame(width: min(330, page.width - 40))
                        .background(Theme.card, in: RoundedRectangle(cornerRadius: 22))
                        .shadow(color: .black.opacity(0.22), radius: 22, y: 12)
                        .scaleEffect(1.03)
                        .position(x: min(max(held.at.x - page.minX, 185), max(185, page.width - 185)), y: held.at.y - page.minY - 44)
                }
                .allowsHitTesting(false).accessibilityHidden(true)
            }
        }
        .animation(.snappy(duration: 0.28), value: held?.job.id)
        .sensoryFeedback(.impact(weight: .medium), trigger: held?.job.id) { $1 != nil }
        .sensoryFeedback(.selection, trigger: held?.over) { $1 != nil }
        .sheet(item: $open) { job in JobSheet(job: job, all: all, computers: computers).environment(here) }
        .task(id: all.map { $0["machineId"].text }) { await computers.follow(all, here.session) }
        .task(id: Set(jobs.map(\.threadId))) { await computers.followPlaces(Set(jobs.map(\.threadId)).filter { !$0.isEmpty }.sorted(), here.session) }
    }

    /// The busiest first, what sleeps last.
    static func order(_ all: [JSON]) -> [JSON] {
        all.sorted { ($0["online"].isTrue ? 0 : 1, -$0["runs"]["turns"].count, $0.machineName) < ($1["online"].isTrue ? 0 : 1, -$1["runs"]["turns"].count, $1.machineName) }
    }

    /// Everything that could leave the fullest computer, each to where there is room.
    private func clearing(_ all: [JSON], _ jobs: [Job]) -> [(job: Job, to: JSON)] {
        let full = all.filter { machine in jobs.contains { $0.shownOn == machine["machineId"].text && $0.moving?.mayMove == true } }
            .max { ($0.busy ?? 0) < ($1.busy ?? 0) }
        guard let full, (full.busy ?? 0) >= 50 else { return [] }
        return jobs.filter { $0.shownOn == full["machineId"].text && $0.moving?.mayMove == true }
            .compactMap { job in Computers.best(for: job, all).map { (job, $0) } }
    }

    // MARK: - the finger

    private func lift(_ at: CGPoint, _ jobs: [Job]) {
        frames.held = Date()
        guard let job = jobs.first(where: { frames.jobs[$0.id]?.contains(at) == true }), let moving = job.moving else { return }
        guard moving.mayMove else {
            withAnimation(.linear(duration: 0.4)) { shaking = job.id }
            Task {
                try? await Task.sleep(for: .seconds(0.45))
                shaking = nil
            }
            let server = here.machines.json["machines"].list.first { $0["kind"].text == "space" }?.machineName ?? "the server"
            here.toast = Toast(words: "Shared work stays on \(server)")
            return
        }
        held = Held(job: job, at: at)
    }

    private func follow(_ at: CGPoint, _ all: [JSON]) {
        guard let job = held?.job else { return }
        held?.at = at
        let over = all.first { frames.cards[$0["machineId"].text]?.contains(at) == true }
        held?.over = over.flatMap { Computers.cannot(job, $0) == nil ? $0["machineId"].text : nil }
    }

    private func letGo(_ all: [JSON]) {
        frames.held = Date()
        guard let held else { return }
        self.held = nil
        if let to = all.first(where: { $0["machineId"].text == held.over }) { here.move([(held.job, to)], model) }
    }
}

/// Where the cards and the jobs are on the screen. Not watched: it changes with every step of the scroll.
@MainActor
final class Frames {
    var cards: [String: CGRect] = [:]
    var jobs: [String: CGRect] = [:]
    /// When a job was held last.
    var held = Date.distantPast
}

/// A long press that then follows the finger, without getting in the way of the scroll or a press.
private struct Lift: UIGestureRecognizerRepresentable {
    let began: (CGPoint) -> Void
    let moved: (CGPoint) -> Void
    let ended: () -> Void

    /// The rows are buttons as well, and a button would keep the press for itself.
    final class Together: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizer(_ one: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Together { Together() }

    func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
        let press = UILongPressGestureRecognizer()
        press.delegate = context.coordinator
        press.minimumPressDuration = 0.3
        return press
    }

    func handleUIGestureRecognizerAction(_ press: UILongPressGestureRecognizer, context: Context) {
        let at = context.converter.location(in: .global)
        switch press.state {
        case .began:
            alone(press)
            began(at)
        case .changed: moved(at)
        case .ended, .cancelled, .failed: ended()
        default: break
        }
    }

    /// From here on the finger carries: the scroll and the swipe back let go of it.
    private func alone(_ press: UIGestureRecognizer) {
        var view = press.view
        while let one = view {
            for other in one.gestureRecognizers ?? [] where other is UIPanGestureRecognizer {
                other.isEnabled = false
                other.isEnabled = true
            }
            view = one.superview
        }
    }
}

private struct Advice: View {
    @Environment(AppModel.self) private var model
    let from: JSON
    let job: Job
    let to: JSON
    let move: () -> Void

    var body: some View {
        HStack(spacing: 14) {
            Text(verbatim: "\(from.machineName) is almost full. \(to.machineName) has room for \"\(model.title(job))\".")
                .font(.subheadline).foregroundStyle(Theme.ink3).frame(maxWidth: .infinity, alignment: .leading)
            Button(action: move) {
                Text("Move it").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.actInk)
                    .padding(.horizontal, 18).frame(minHeight: 44).background(Theme.act, in: Capsule())
            }
            .buttonStyle(Shrink())
        }
        .padding(.horizontal, 22).padding(.vertical, 6)
    }
}

/// One computer: how full it is, and its jobs. It folds while a job is carried and says whether it can take it.
private struct ComputerCard: View {
    @Environment(Here.self) private var here
    let machine: JSON
    let jobs: [Job]
    let frames: Frames
    let held: ComputePage.Held?
    let shaking: String?
    let open: (Job) -> Void

    var body: some View {
        let no = held.flatMap { Computers.cannot($0.job, machine) }
        let asleep = !machine["online"].isTrue
        VStack(spacing: 0) {
            Button { here.go(.computer(machine["machineId"].text)) } label: {
                HStack(spacing: 16) {
                    ComputerMark(machine, width: 52).frame(width: 54)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: machine.machineName).font(.headline)
                        Text(verbatim: held == nil ? machine.roomWords : no ?? "Room for it").font(.subheadline).foregroundStyle(Theme.ink3)
                    }
                    Spacer(minLength: 0)
                    if let busy = machine.busy {
                        VStack(alignment: .trailing, spacing: 6) {
                            Text("\(busy)%").font(.subheadline.weight(.semibold))
                            Level(part: Double(busy) / 100, width: 56)
                        }
                    }
                }
                .padding(.horizontal, 18).padding(.vertical, 14)
                .contentShape(Rectangle())
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(machine.machineName), \(machine.roomWords)\(machine.busy.map { ", \($0)% busy" } ?? "")")
            }
            .buttonStyle(RowPress())
            if held == nil {
                ForEach(jobs) { job in
                    Hair(from: 74)
                    Button { open(job) } label: { JobRow(job: job).padding(.horizontal, 18) }
                        .buttonStyle(RowPress()).disabled(job.threadId.isEmpty)
                        .modifier(Shake(on: shaking == job.id))
                        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frames.jobs[job.id] = $0 }
                        .onDisappear { frames.jobs[job.id] = nil }
                        .accessibilityAction(named: "Move to another computer") { open(job) }
                }
            }
        }
        .foregroundStyle(Theme.ink)
        .clipShape(RoundedRectangle(cornerRadius: 26))
        .card(26)
        .overlay {
            if held?.over == machine["machineId"].text { RoundedRectangle(cornerRadius: 26).strokeBorder(Theme.ink, lineWidth: 2.5) }
        }
        .opacity(held == nil ? (asleep ? 0.55 : 1) : no == nil ? 1 : 0.4)
    }
}

/// Side to side: no.
private struct Shake: ViewModifier {
    let on: Bool

    func body(content: Content) -> some View {
        content.keyframeAnimator(initialValue: 0.0, trigger: on) { view, x in view.offset(x: x) } keyframes: { _ in
            for x in on ? [-7.0, 7, -5, 5, 0] : [0] { LinearKeyframe(x, duration: 0.07) }
        }
    }
}

struct Level: View {
    /// 0 to 1.
    let part: Double
    var width: CGFloat?

    var body: some View {
        GeometryReader { room in
            Capsule().fill(Theme.ink.opacity(0.1)).overlay(alignment: .leading) {
                Capsule().fill(part > 0.85 ? Theme.amber : Theme.ink).frame(width: room.size.width * min(1, max(0.04, part)))
            }
        }
        .frame(width: width, height: 5)
        .accessibilityHidden(true)
    }
}

struct JobRow: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let job: Job

    var body: some View {
        let who = job.agentId.isEmpty ? "" : model.name(Party(kind: "agent", id: job.agentId))
        let title = model.title(job)
        HStack(spacing: 14) {
            Group {
                if job.agentId.isEmpty { Square(symbol: "bolt", size: 34) } else { AgentFace(id: job.agentId, size: 34, state: job.waiting ? .needs : .working) }
            }
            .frame(width: 42)
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: title).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(verbatim: job.whose).font(.footnote).foregroundStyle(job.waiting ? Theme.amber : Theme.ink3).lineLimit(1)
            }
            Spacer(minLength: 4)
            Text(verbatim: job.lasted ?? "").font(.footnote).foregroundStyle(Theme.ink3).fixedSize()
        }
        .foregroundStyle(Theme.ink)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel([who == title ? "" : who, title, job.whose, job.waiting ? "" : "\(max(1, job.minutes)) minutes"].filter { !$0.isEmpty }.joined(separator: ", "))
    }
}

extension Job {
    /// "Your chat", "Shared work, needs your yes", "Comes here after this answer".
    var whose: String {
        if sentTo != nil { return "Comes here after this answer" }
        let base = moving.map { $0.mayMove ? "Your chat" : "Shared work" } ?? ""
        if waiting { return base.isEmpty ? "Needs a yes" : base + ", needs a yes" }
        return base.isEmpty ? "Working" : base
    }
}
