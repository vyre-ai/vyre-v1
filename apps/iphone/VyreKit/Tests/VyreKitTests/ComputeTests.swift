import Foundation
import Testing
@testable import VyreKit

/// Where work may go, and what a terminal shows.
@Suite struct Compute {
  let answer: JSON = [
    "private": true, "pinned": false, "effective": ["target": "device", "deviceId": "dev_1"],
    "options": [
      ["target": "device", "deviceId": "dev_1", "name": "This computer", "online": true], ["target": "server", "serverId": "srv_1", "name": "Attic", "online": false],
      ["target": "space", "name": "The Space", "online": true],
    ],
  ]

  @Test func aChatKnowsWhereItMayGo() throws {
    let moving = try #require(Moving(answer))
    #expect(moving.mayMove && moving.next == "device:dev_1")
    #expect(moving.offers("space") && !moving.offers("srv_1") && !moving.offers("device:dev_2"))
    #expect(Moving(.null) == nil)
  }

  @Test func aMoveNamesTheMachineAsTheServerWantsIt() throws {
    #expect(Moving.order("t", to: "space") == ["threadId": "t", "target": "space"])
    #expect(Moving.order("t", to: "device:dev_1") == ["threadId": "t", "target": "device", "deviceId": "dev_1"])
    #expect(Moving.order("t", to: "srv_1") == ["threadId": "t", "target": "server", "serverId": "srv_1"])
    // it was not pinned before, so the way back is that Vyre picks again
    #expect(try #require(Moving(answer)).undo("t") == ["threadId": "t", "target": "auto"])
  }

  @Test func aTerminalKeepsItsColoursAndNothingElse() {
    let lines = TerminalText.lines("plain \u{1B}[1;32mgreen\u{1B}[0m\n\u{1B}[38;5;196mred\u{1B}[39m \u{1B}[7mturned\u{1B}[27m\u{1B}[2K\n")
    #expect(lines.count == 3)
    #expect(lines[0].map(\.text) == ["plain ", "green"])
    #expect(lines[0][1].look.ink == 2 && lines[0][1].look.bold)
    #expect(lines[1].map(\.text) == ["red", " ", "turned"])
    #expect(lines[1][0].look.exact == 0xFF0000 && lines[1][2].look.turned)
    #expect(TerminalText.lines("cut \u{1B}[3").first?.map(\.text) == ["cut "], "a sign that was cut off is not shown")
    let ends = TerminalText.lines("a  b   \u{1B}[1m  \u{1B}[0m\n\u{1B}[7mmenu   \u{1B}[0m \n   ").map { TerminalText.trimmed($0).map(\.text) }
    #expect(ends == [["a  b"], ["menu   "], []])
  }

  @Test func theSpaceThatWasPickedOpensFirst() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    try await phone.accounts.front(session.account)
    #expect(try await phone.accounts.all().map(\.id) == [session.account.id])
  }
}
