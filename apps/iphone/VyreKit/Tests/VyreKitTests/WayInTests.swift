import Foundation
import Testing
@testable import VyreKit

private let mine = PhoneKey(word: "only-this-phone-holds-this-0001", challenge: "d2eb2a1c120036822fcefcb7b2fc91f442c38c82c0bc2a8914662beac4839317")
private let theirs = PhoneKey(word: "only-the-other-phone-holds-this", challenge: "35e48ac4ac15910de501dad097de68a7b2f123ac86a6f645fc269b5753c653be")

@Suite struct ScanCodeTests {
  @Test func theAddressAndTheWord() throws {
    let code = try ScanCode("https://Acme.vyre.run/#scan=a_b-c%3D")
    #expect(code.address == ServerAddress("acme.vyre.run"))
    #expect(code.secret == "a_b-c=")
  }

  @Test func theWordIsNeverWritten() throws {
    let code = try ScanCode("https://acme.vyre.run/#scan=hidden")
    var out = "\(code) \(String(reflecting: code)) \(mine) \(String(reflecting: mine))"
    dump(code, to: &out)
    dump(mine, to: &out)
    #expect(!out.contains("hidden"))
    #expect(!out.contains(mine.word))
  }

  @Test(arguments: [
    ("https://acme.vyre.run/", ScanCode.Trouble.notVyre), ("hello", .notVyre), ("WIFI:S:home;P:pass;;", .notVyre), ("https://acme.vyre.run/#scan=", .notVyre),
    ("https://acme.vyre.run/#scan=x&box=key", .relay), ("http://192.168.1.4:4000/#scan=x", .notSafe), ("https://me:pw@acme.vyre.run/#scan=x", .notSafe),
  ])
  func whatCanNotBeUsed(_ text: String, _ trouble: ScanCode.Trouble) {
    #expect(throws: trouble) { try ScanCode(text) }
  }
}

@Suite struct WayInTests {
  struct Shown: Decodable { var scanId: String }

  let vyre: TestVyre
  let phone: Accounts

  init() throws {
    vyre = try TestVyre()
    phone = Self.phone()
  }

  static func phone() -> Accounts {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("way-in-" + UUID().uuidString)
    return Accounts(root: root, secrets: MemorySecrets(), sockets: TestSockets(), deviceName: "Test iPhone", appVersion: "1.0.0")
  }

  /// The picture on the computer.
  func shown() throws -> (id: String, code: ScanCode) {
    let made = try vyre.call("identity.scan_start", [:])
    return (made["scanId"] as? String ?? "", try ScanCode("\(vyre.ready.url)/#scan=\(made["secret"] as? String ?? "")"))
  }

  @Test func whoAnswersIsSaidBeforeASignIn() async throws {
    let team = try await phone.team(at: vyre.address)
    #expect(team.name == "Acme")
    #expect(team.password)
    #expect(!team.unclaimed)
    #expect(team.picture == nil)
  }

  @Test func theRightNumberLetsThisPhoneIn() async throws {
    let (id, code) = try shown()
    let knock = try await phone.knock(code, key: mine)
    // the answer got lost and the phone asks again
    #expect(try await phone.knock(code, key: mine).number == knock.number)
    async let step = phone.letIn(knock, every: .milliseconds(50))
    try await Task.sleep(for: .milliseconds(300))
    #expect(try await phone.all().isEmpty)
    _ = try vyre.call("identity.scan_approve", ["scanId": id, "number": knock.number])
    guard case .signedIn(let account) = try await step else { throw TestError(what: "not signed in") }
    #expect(account.personId == vyre.ready.me)
    #expect(try await phone.all() == [account])
    // it works once
    await #expect(throws: Knock.Ended.self) { try await phone.knock(code, key: theirs) }
    await #expect(throws: Knock.Ended.expired) { try await phone.letIn(knock) }
  }

  @Test func aWrongNumberLetsNobodyIn() async throws {
    let (id, code) = try shown()
    let knock = try await phone.knock(code, key: mine)
    _ = try vyre.call("identity.scan_approve", ["scanId": id, "number": knock.number == "10" ? "11" : "10"])
    await #expect(throws: Knock.Ended.wrongNumber) { try await phone.letIn(knock) }
    #expect(try await phone.all().isEmpty)
  }

  @Test func closedOnTheComputer() async throws {
    let (id, code) = try shown()
    let knock = try await phone.knock(code, key: mine)
    _ = try vyre.call("identity.scan_cancel", ["scanId": id])
    await #expect(throws: Knock.Ended.cancelled) { try await phone.letIn(knock) }
  }

  @Test func aSecondPhoneEndsIt() async throws {
    let code = try shown().code
    let knock = try await phone.knock(code, key: mine)
    await #expect(throws: Knock.Ended.secondPhone) { try await Self.phone().knock(code, key: theirs) }
    await #expect(throws: Knock.Ended.secondPhone) { try await phone.letIn(knock) }
  }

  @Test func aCodeTheServerDoesNotKnowIsTooOld() async throws {
    let code = try ScanCode("\(vyre.ready.url)/#scan=long-gone")
    await #expect(throws: Knock.Ended.expired) { try await phone.knock(code, key: mine) }
  }

  @Test func aBrokenLineDoesNotEndIt() async throws {
    let (id, code) = try shown()
    let knock = try await phone.knock(code, key: mine)
    _ = try vyre.call("identity.scan_approve", ["scanId": id, "number": knock.number])
    vyre.freeze()
    async let step = phone.letIn(knock, every: .milliseconds(50))
    try await Task.sleep(for: .seconds(1))
    vyre.thaw()
    guard case .signedIn = try await step else { throw TestError(what: "not signed in") }
  }

  @Test func aNameHidesNothing() {
    #expect(Accounts.plain(" Ac\u{202E}me\n ") == "Acme")
    #expect(Accounts.plain("\u{200B}") == nil)
    #expect(Accounts.picture("data:image/svg+xml;base64,AAAA") == nil)
    #expect(Accounts.picture("data:image/png;base64,AAAA")?.count == 3)
  }
}
