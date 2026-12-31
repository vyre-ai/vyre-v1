import SwiftUI
import VyreKit

/// What is connected, and what agents have learned to do.
struct SkillsPage: View {
    @Environment(Here.self) private var here
    @State private var connections = Answer("connections.list", ["whose": "all", "limit": 100])
    @State private var skills = Answer("skills.list")

    var body: some View {
        let on = connections.json["connections"].list
        let own = skills.json["skills"].list.filter { $0["tier"].text != "builtin" }
        PlainPage(title: "Skills & Connectors") {
            Heading("Connectors")
            if on.isEmpty { Calm(answer: connections, empty: "Nothing is connected yet.") }
            ForEach(on, id: \.["connectionId"].text) { one in
                if one != on.first { Hair() }
                Line(title: one["title"].text, note: Self.state(one), amber: ["needs_reconnect", "failing"].contains(one["state"].text)) { Square(symbol: "powerplug") }
            }
            Heading("Skills")
            if own.isEmpty { Calm(answer: skills, empty: "No skills of your own yet.") }
            ForEach(own, id: \.["name"].text) { skill in
                if skill != own.first { Hair() }
                Line(title: skill["name"].text, note: skill["enabled"].isTrue ? skill["description"].text : "Off") { Square(symbol: "book") }
            }
        }
        .follows(here.session, connections, skills)
    }

    static func state(_ one: JSON) -> String {
        switch one["state"].text {
        case "active": one["owner"]["kind"].text == "space" ? "For everyone" : "Only you"
        case "paused": "Paused"
        case "needs_reconnect": "Sign in again on your computer"
        case "failing": "Does not answer now"
        default: "Being connected"
        }
    }
}
