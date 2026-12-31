import SwiftUI
import VyreKit

/// The AI accounts agents work on, and what is left of each.
struct AccountsPage: View {
    @Environment(Here.self) private var here
    @State private var ai = Answer("engine.my_ai")

    var body: some View {
        let all = ai.json["accounts"].list
        let today = ai.json["use"]["today"]
        PlainPage(title: "AI accounts") {
            if all.isEmpty { Calm(answer: ai, empty: "No AI account is connected. Connect one in Vyre on your computer.") }
            ForEach(all, id: \.["ref"].text) { account in
                VStack(alignment: .leading, spacing: 10) {
                    Text(verbatim: account["name"].text.replacingOccurrences(of: "_", with: " ")).font(.body.weight(.semibold))
                    if !account["usable"].isTrue {
                        Text(verbatim: account["why"].text.nonEmpty ?? "Can not be used now.").font(.subheadline).foregroundStyle(Theme.amber)
                    }
                    meter("These 5 hours", account["limits"]["session"])
                    meter("This week", account["limits"]["week"])
                    if account["limits"]["session"]["pct"].number == nil, account["limits"]["week"]["pct"].number == nil, account["kind"].text == "subscription" {
                        Text("How much is left is known after its next answer.").font(.subheadline).foregroundStyle(Theme.ink3)
                    }
                }
                .foregroundStyle(Theme.ink)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(18).card().padding(.horizontal, 16).padding(.vertical, 6)
            }
            if today["turns"].count > 0 {
                Text("\(today["turns"].count) answers today, \(ai.json["use"]["month"]["turns"].count) this month")
                    .font(.footnote).foregroundStyle(Theme.ink3).padding(.horizontal, 22).padding(.top, 10)
            }
        }
        .follows(here.session, ai)
    }

    @ViewBuilder private func meter(_ name: String, _ limit: JSON) -> some View {
        if let used = limit["pct"].number {
            let left = max(0, 100 - used)
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(name)
                    Spacer()
                    Text("\(Int(left.rounded()))% left").foregroundStyle(left < 15 ? Theme.amber : Theme.ink3)
                }
                .font(.subheadline)
                ProgressView(value: left, total: 100).tint(left < 15 ? Theme.amber : Theme.ink)
                if let at = limit["resetsAt"].number { Text("Full again \(When.until(at))").font(.footnote).foregroundStyle(Theme.ink3) }
            }
            .accessibilityElement(children: .combine)
        }
    }
}

enum AccountWords {
    /// What is left of the account used most, when the server could read it.
    static func left(_ ai: JSON) -> String {
        let used = ai["accounts"].list.first { $0["usable"].isTrue }?["limits"]
        guard let pct = [used?["session"]["pct"].number, used?["week"]["pct"].number].compactMap({ $0 }).max() else { return "" }
        return "\(Int(max(0, 100 - pct).rounded()))% left"
    }
}
