import SwiftUI
import VyreKit

/// What an agent did for an answer, folded into one line. A press opens it.
struct StepsLine: View {
    let steps: [Step]
    @State private var open = false
    @State private var all = false
    @Environment(\.accessibilityReduceMotion) private var still

    /// A long piece of work has hundreds; the newest say where it is.
    private static let shown = 12

    var body: some View {
        if !steps.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                Button { withAnimation(still ? nil : .snappy) { open.toggle() } } label: {
                    HStack(spacing: 7) {
                        Image(systemName: "clock").accessibilityHidden(true)
                        Text(verbatim: StepWords.done(steps)).lineLimit(1)
                        Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).rotationEffect(.degrees(open ? 180 : 0))
                            .accessibilityHidden(true)
                    }
                    .font(.subheadline).foregroundStyle(Theme.ink3)
                    .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint(open ? "Closes the steps" : "Shows the steps")
                if open {
                    VStack(alignment: .leading, spacing: 9) {
                        let before = all ? 0 : max(0, steps.count - Self.shown)
                        if before > 0 {
                            Button("\(before) before these") { all = true }.buttonStyle(Quiet()).font(.footnote.weight(.semibold)).padding(.vertical, -8)
                        }
                        ForEach(steps.suffix(steps.count - before)) { StepRow(step: $0) }
                    }
                    .padding(.leading, 12).padding(.bottom, 14)
                    .overlay(alignment: .leading) { Rectangle().fill(Theme.ink3.opacity(0.25)).frame(width: 2).padding(.bottom, 14) }
                    .transition(.opacity)
                }
            }
            .padding(.vertical, -8)
        }
    }
}

/// One step. Where it read or changed something, a press shows what.
struct StepRow: View {
    let step: Step
    @State private var open = false

    var body: some View {
        let more = step.more ?? ""
        Button { if !more.isEmpty { open.toggle() } } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(verbatim: step.say)
                        .foregroundStyle(step.failed ? Theme.amber : Theme.ink2).lineLimit(3).multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if step.failed {
                        Text("Did not work").foregroundStyle(Theme.amber)
                    } else if step.running {
                        Text("Now").foregroundStyle(Theme.ink3)
                    } else if let ms = step.ms, ms >= 1000 {
                        Text(StepWords.lasted(ms)).foregroundStyle(Theme.ink3)
                    }
                    if !more.isEmpty {
                        Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(Theme.ink3)
                            .rotationEffect(.degrees(open ? 180 : 0)).accessibilityHidden(true)
                    }
                }
                if open { Text(verbatim: more).foregroundStyle(Theme.ink3).multilineTextAlignment(.leading) }
            }
            .font(.footnote).frame(minHeight: 30).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }
}
