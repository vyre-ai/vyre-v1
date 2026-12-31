import SwiftUI
import VyreKit

/// What is in the Vault, by name. What is inside is never read by the phone.
struct VaultPage: View {
    @Environment(Here.self) private var here
    @State private var items = Answer("vault.items.list", ["limit": 200])

    var body: some View {
        let all = items.json["items"].list
        PlainPage(title: "Vault") {
            if all.isEmpty { Calm(answer: items, empty: "Nothing is kept here yet.") }
            ForEach([("Only you", "mine"), ("Shared", "shared")], id: \.1) { name, scope in
                let some = all.filter { $0["scope"].text == scope }
                if !some.isEmpty {
                    if some.count < all.count { Heading(name) }
                    ForEach(some, id: \.["id"].text) { item in
                        if item != some.first { Hair() }
                        Line(title: item["name"].text.replacingOccurrences(of: "_", with: " "), note: Self.note(item, here)) { Square(symbol: Self.symbol(item["kind"].text)) }
                    }
                }
            }
        }
        .follows(here.session, items)
    }

    /// Which agents may fill it in, as each agent's own settings say.
    static func note(_ item: JSON, _ here: Here) -> String {
        let users = here.agents.json["agents"].list.filter { $0["vaultKeys"].list.contains { [item["name"].text, item["handle"].text].contains($0.text) } }
            .map { $0["name"].text }
        if !users.isEmpty { return "\(users.formatted(.list(type: .and))) may use it" }
        if let at = item["lastUsedAt"].number { return "\(kind(item["kind"].text)), used \(When.ago(at))" }
        return kind(item["kind"].text)
    }

    private static func kind(_ word: String) -> String {
        switch word {
        case "login": "Sign-in"
        case "api_key": "Key"
        case "env": "Settings for a program"
        case "card": "Card"
        case "note": "Note"
        case "totp": "Codes"
        case "ssh_key": "Key for a server"
        case "ai_subscription": "AI account"
        default: "Kept safe"
        }
    }

    private static func symbol(_ kind: String) -> String {
        switch kind {
        case "card": "creditcard"
        case "note": "note.text"
        case "ai_subscription": "sparkle"
        case "api_key", "ssh_key": "key"
        default: "lock"
        }
    }
}
