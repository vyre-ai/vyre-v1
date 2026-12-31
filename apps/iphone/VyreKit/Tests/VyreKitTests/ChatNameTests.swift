import Foundation
import Testing
@testable import VyreKit

/// The cases of the server's own test (modules/chat/tests/chat-name.test.ts), and the shapes a phone gets.
@Suite struct ChatNames {
  private let names = [
    "usr_alina": "Alina", "usr_omar": "Omar Haddad", "agt_dex": "Dex", "agt_mira": "Mira", "usr_x": "Xan", "usr_y": "Yves",
  ]
  private func name(_ title: String?, _ agents: [String], _ people: [String], kind: String = "chat") -> String? {
    chatName(title: title, kind: kind, agents: agents, people: people) { names[$0] }
  }

  @Test func aChatWithOnePersonHasTheirName() {
    #expect(name(nil, [], ["usr_alina"]) == "Alina")
    #expect(name("Heyy", [], ["usr_alina"]) == "Alina")
  }

  @Test func anyOtherHasItsTitleAndUntilThenWhoIsInIt() {
    #expect(name("GHL onboarding goal", ["agt_dex"], []) == "GHL onboarding goal")
    for title in ["", "New chat", "Chat", " Untitled ", nil] { #expect(name(title, ["agt_dex"], []) == "Dex") }
    #expect(name(nil, ["agt_dex"], ["usr_alina"]) == "Dex and Alina")
    #expect(name(nil, ["agt_dex", "agt_mira"], ["usr_alina"]) == "Dex, Mira and Alina")
    #expect(name(nil, ["agt_dex", "agt_mira"], ["usr_alina", "usr_x", "usr_y"]) == "Dex, Mira, Alina and 2 more")
    #expect(name(nil, [], []) == "Chat")
    #expect(name("launch", [], ["usr_alina"], kind: "channel") == "launch")
    #expect(!hasRealTitle("New chat"))
    #expect(hasRealTitle("Rivera intake"))
    #expect(joinNames(["A", "B"]) == "A and B")
  }

  @Test func aNameThatIsNotKnownYetIsNotMadeUp() {
    #expect(name("New chat", [], ["usr_later"]) == nil)
    #expect(name("New chat", ["agt_dex", "agt_later"], []) == nil)
    #expect(name("Prices", ["agt_later"], []) == "Prices")
  }

  /// `chat.recent` gives the others, `threads.get` everybody, and both say "New chat" or nothing.
  @Test func theRowsAsTheServerSendsThem() throws {
    func row(_ json: String) throws -> ChatRow { try JSONDecoder().decode(ChatRow.self, from: Data(json.utf8)) }
    let common = #""threadId":"thr_1","kind":"chat","unread":0,"working":false,"starred":false,"lastAt":1"#
    let one = try row(#"{\#(common),"title":"New chat","agents":[],"people":["usr_alina"]}"#)
    #expect(one.name("usr_me") { names[$0] } == "Alina")
    #expect(one.person("usr_me") == "usr_alina")
    #expect(one.maybeEmpty("usr_me"))
    let all = try row(#"{\#(common),"title":"","agents":[],"people":["usr_me","usr_alina"]}"#)
    #expect(all.name("usr_me") { names[$0] } == "Alina")
    let two = try row(#"{\#(common),"title":"New chat","agents":[],"people":["usr_alina","usr_x"]}"#)
    #expect(two.name("usr_me") { names[$0] } == "Alina and Xan")
    #expect(two.person("usr_me") == nil)
    let agent = try row(#"{\#(common),"title":"New chat","agents":["agt_dex"],"people":[]}"#)
    #expect(agent.name("usr_me") { names[$0] } == "Dex")
    let renamed = try row(#"{\#(common),"title":"Lunch","agents":[],"people":["usr_alina"]}"#)
    #expect(renamed.name("usr_me") { names[$0] } == "Alina")
    let named = try row(#"{\#(common),"title":"Lunch","agents":["agt_dex"],"people":["usr_alina"]}"#)
    #expect(named.name("usr_me") { names[$0] } == "Lunch")
    #expect(!named.maybeEmpty("usr_me"))
    let said = try row(#"{\#(common),"title":"New chat","agents":[],"people":["usr_alina"],"preview":"Lunch?"}"#)
    #expect(!said.maybeEmpty("usr_me"))
  }
}
