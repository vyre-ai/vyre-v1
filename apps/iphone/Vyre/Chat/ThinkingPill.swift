import SwiftUI
import VyreKit

/// Above the box while an agent works: its face, what it does now and for how long. A press opens the steps.
struct ThinkingPill: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var still
    let turn: Turn
    @State private var open = false

    var body: some View {
        let now = StepWords.now(turn.steps) ?? "Thinking"
        let step = turn.steps.last { $0.running } ?? turn.steps.last
        let name = model.name(Party(kind: "agent", id: turn.agentId))
        Button { open = true } label: {
            HStack(spacing: 9) {
                AgentFace(id: turn.agentId, size: 34, state: .working).overlay { Ring() }.frame(width: 40, height: 40)
                Image(systemName: Self.symbol(step?.kind)).font(.footnote.weight(.semibold)).foregroundStyle(Theme.ink2)
                Text(verbatim: now).font(.subheadline.weight(.semibold)).lineLimit(1).contentTransition(.opacity)
                    .modifier(Shine())
                TimelineView(.periodic(from: turn.since, by: 1)) { time in
                    Text("\(max(0, Int(time.date.timeIntervalSince(turn.since)))) s").font(.subheadline).monospacedDigit().foregroundStyle(Theme.ink3)
                }
            }
            .padding(.leading, 6).padding(.trailing, 16).frame(minHeight: 52)
            .contentShape(Capsule())
        }
        .buttonStyle(Shrink())
        .foregroundStyle(Theme.ink)
        .glass(Capsule(), press: true)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .animation(still ? nil : .snappy, value: now)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(name), \(now)")
        .accessibilityHint("Shows the steps")
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("thinking")
        .sheet(isPresented: $open) { StepsSheet(who: turn.agentId, name: name, steps: turn.steps) }
    }

    static func symbol(_ kind: String?) -> String {
        let kind = kind ?? ""
        if kind.contains("read") || kind.contains("file") { return "doc.text" }
        if kind.contains("search") || kind.contains("find") { return "magnifyingglass" }
        if kind.contains("web") || kind.contains("browse") { return "globe" }
        if kind.contains("command") || kind.contains("run") || kind.contains("terminal") { return "terminal" }
        if kind.contains("edit") || kind.contains("write") { return "pencil" }
        return "sparkle"
    }
}

/// Goes round the face while it works.
private struct Ring: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var turned = false

    var body: some View {
        Circle().trim(from: 0, to: 0.3).stroke(Theme.ink.opacity(0.55), style: StrokeStyle(lineWidth: 2, lineCap: .round))
            .padding(-2)
            .rotationEffect(.degrees(turned && !still ? 360 : 0))
            .animation(still ? nil : .linear(duration: 1.1).repeatForever(autoreverses: false), value: turned)
            .onAppear { turned = true }
            .accessibilityHidden(true)
    }
}

/// A light that passes over the words.
private struct Shine: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var passed = false

    func body(content: Content) -> some View {
        if still {
            content
        } else {
            content
                .mask {
                    GeometryReader { box in
                        LinearGradient(colors: [.black, .black.opacity(0.35), .black], startPoint: .leading, endPoint: .trailing)
                            .frame(width: box.size.width * 3)
                            .offset(x: passed ? 0 : -box.size.width * 2)
                    }
                }
                .animation(.linear(duration: 1.8).repeatForever(autoreverses: false), value: passed)
                .onAppear { passed = true }
        }
    }
}

private struct StepsSheet: View {
    let who: String
    let name: String
    let steps: [Step]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 10) {
                    AgentFace(id: who, size: 36, state: .working).accessibilityHidden(true)
                    Text(verbatim: name).font(.title3.bold()).accessibilityAddTraits(.isHeader)
                }
                if steps.isEmpty {
                    Text("Thinking. No steps yet.").font(.subheadline).foregroundStyle(Theme.ink3)
                }
                ForEach(steps) { StepRow(step: $0) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(22)
        }
        .foregroundStyle(Theme.ink)
        .presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationBackground(Theme.card)
    }
}
