import Foundation
import Testing
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif
@testable import VyreKit

@Suite struct Sessions {
  @Test func aChatFromSignInToSignOut() async throws {
    let vyre = try TestVyre()
    let thread = vyre.ready.threadId
    var phone = Phone(root: vyre.dir.appendingPathComponent("phone"))

    // the wrong password says so and keeps nothing
    await #expect(throws: CallError.self) { try await phone.accounts.signIn(vyre.address, username: "dana", password: "wrong") }
    #expect(try await phone.accounts.all().isEmpty)

    var session = try await phone.signIn(vyre)
    #expect(session.account.name == "Dana Reyes")
    await session.wake()
    _ = try await first(await session.lines(), "live") { $0 == .live }
    _ = try await first(await session.chatList(), "the list") { list in
      (list.today + list.earlier + list.yesterday + list.starred).contains { $0.threadId == thread }
    }

    // the answer comes in pieces
    try vyre.script(["text": "The weather is fine today.", "pieces": ["The ", "weather ", "is ", "fine ", "today."], "gapMs": 300])
    let all = await session.chat(thread)
    let seen = Task { () -> [[String]] in
      var out: [[String]] = []
      for await chat in all {
        out.append(chat.texts)
        if chat.texts.last == "The weather is fine today." { return out }
      }
      return out
    }
    try await session.send("How is the weather?", to: thread)
    _ = try await first(await session.chat(thread), "the whole answer") { $0.texts.suffix(2) == ["How is the weather?", "The weather is fine today."] }
    let steps = await seen.value.compactMap(\.last)
    print("seen while writing: \(steps)")
    #expect(steps.contains("unsent:How is the weather?"))
    #expect(steps.filter { $0.hasPrefix("writing:") && $0 != "writing:" }.count >= 2)

    // the server dies and comes back: the line opens again by itself, and what happened meanwhile is there
    vyre.kill()
    _ = try await first(await session.lines(), "noticed") { $0 == .connecting }
    try await session.send("Sent without a server", to: thread)
    try vyre.start()
    _ = try await first(await session.chat(thread), within: 40, "sent by itself") { $0.texts.contains("Sent without a server") }
    _ = try await first(await session.lines(), within: 40, "live again") { $0 == .live }
    _ = try vyre.call("chat.post", ["threadId": thread, "body": "From my computer", "idempotencyKey": "pc"])
    _ = try await first(await session.chat(thread), "from the computer") { $0.texts.contains("From my computer") }

    // the app starts again without a line: what was known is shown at once, and a new message waits
    await session.pause()
    phone = phone.restarted()
    phone.line.set(.before)
    session = try #require(try await phone.accounts.open(session.account))
    let kept = try await first(await session.chat(thread), "kept") { _ in true }
    #expect(!kept.fresh)
    #expect(kept.texts.contains("From my computer"))
    try await session.send("Not sent yet", to: thread)
    guard case .unsent(let left) = try await phone.accounts.signOut(session.account) else { throw TestError(what: "signed out over an unsent message") }
    #expect(left.map(\.body) == ["Not sent yet"])

    phone.line.set(.none)
    await session.wake()
    _ = try await first(await session.chat(thread), "sent") { $0.fresh && $0.texts.contains("Not sent yet") }
    let bodies = try vyre.bodies()
    // the agent may answer two of them with the same words; what the person sent stands there once
    for sent in ["How is the weather?", "Sent without a server", "From my computer", "Not sent yet"] {
      #expect(bodies.filter { $0 == sent }.count == 1, "once: \(bodies)")
    }
  }

  @Test func aReplyAndASignOnAMessage() async throws {
    let vyre = try TestVyre()
    let thread = vyre.ready.threadId
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    await session.wake()
    _ = try vyre.call("chat.post", ["threadId": thread, "body": "The first words", "idempotencyKey": "first"])

    func saved(_ body: String, _ fits: @escaping @Sendable (Message) -> Bool = { _ in true }) async throws -> Message {
      let chat = try await first(await session.chat(thread), body) { chat in
        chat.rows.contains { if case .saved(let m) = $0 { m.body == body && fits(m) } else { false } }
      }
      return try #require(chat.rows.lazy.compactMap { if case .saved(let m) = $0, m.body == body { m } else { nil } }.first)
    }
    let words = try await saved("The first words")

    try await session.send("About that", to: thread, replyTo: words.messageId)
    _ = try await saved("About that") { $0.replyTo == words.messageId }

    try await session.react(words, "+1", on: true)
    _ = try await saved("The first words") { $0.reactions?.first { $0.emoji == "+1" }?.by == [session.account.personId] }
    try await session.react(words, "+1", on: false)
    _ = try await saved("The first words") { ($0.reactions ?? []).isEmpty }
  }

  @Test func signedOutFromAfarAndInAgain() async throws {
    let vyre = try TestVyre()
    let thread = vyre.ready.threadId
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    var session = try await phone.signIn(vyre)
    await session.wake()
    _ = try await first(await session.chat(thread), "read") { $0.fresh }
    phone.line.set(.before)
    try await session.send("Written before the sign-out", to: thread)
    _ = try vyre.call("devices.revoke", ["deviceId": session.account.deviceId])
    phone.line.set(.none)
    await session.wake()
    _ = try await first(await session.lines(), within: 40, "signed out") { if case .signedOut = $0 { true } else { false } }
    // nothing of the server's is left the moment the phone says it is signed out; the empty folder may take a moment more to go
    let kept = phone.root.appendingPathComponent(session.account.folderName + "/kept").path
    #expect((FileManager.default.subpaths(atPath: kept) ?? []).isEmpty)
    for _ in 0..<50 where FileManager.default.fileExists(atPath: kept) { try await Task.sleep(for: .milliseconds(100)) }
    #expect(!FileManager.default.fileExists(atPath: kept))
    #expect(await session.allUnsent().count == 1)
    // and in again: the message goes out after all
    session = try await phone.signIn(vyre)
    await session.wake()
    _ = try await first(await session.chat(thread), "sent after signing in again") { $0.fresh && $0.texts.contains("Written before the sign-out") }

    #expect(try await phone.accounts.signOut(session.account) == .done)
    #expect(try await phone.accounts.all().isEmpty)
    #expect(!FileManager.default.fileExists(atPath: phone.root.appendingPathComponent(session.account.folderName).path))
    #expect(try vyre.bodies().filter { $0 == "Written before the sign-out" }.count == 1)
  }

  @Test func whatIsShownIsWrittenDownBeforeAnythingElseIsAsked() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    await session.wake()
    let thread = vyre.ready.threadId
    _ = try await first(await session.chat(thread), "read") { $0.fresh }
    func kept(_ words: String) -> Bool {
      let folder = phone.root.appendingPathComponent(session.account.folderName + "/kept")
      let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
      return files.filter { $0.lastPathComponent.hasPrefix("chat-") }
        .contains { (try? String(contentsOf: $0, encoding: .utf8))?.contains(words) ?? false }
    }
    // the app may be closed at any moment, also while the server still owes an answer
    phone.line.set(.holds("/v1/chat/messages/list"))
    try await session.send("Sent from here", to: thread)
    _ = try await first(await session.chat(thread), "sent") { $0.texts.contains("Sent from here") }
    #expect(kept("Sent from here"))

    phone.line.set(.holds("/v1/engine/live_turns"))
    _ = try vyre.call("chat.post", ["threadId": thread, "body": "Sent from there", "idempotencyKey": "there"])
    let end = Date().addingTimeInterval(10)
    while !kept("Sent from there"), Date() < end { try await Task.sleep(for: .milliseconds(20)) }
    #expect(kept("Sent from there"))
    phone.line.set(.none)
  }

  @Test func whatTheChatShowsAsSentIsNotCalledUnsent() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    await session.wake()
    let thread = vyre.ready.threadId
    _ = try await first(await session.chat(thread), "read") { $0.fresh }
    // the live line brings the message, the answer to the sending itself never comes
    phone.line.set(.answers("/v1/chat/post"))
    try await session.send("Already there", to: thread)
    _ = try await first(await session.chat(thread), "shown as sent") { $0.texts.contains("Already there") }
    #expect(await session.allUnsent().isEmpty)
    #expect(try await phone.accounts.signOut(session.account) == .done)
    #expect(try await phone.accounts.all().isEmpty)
    #expect(try vyre.bodies().filter { $0 == "Already there" }.count == 1)
  }

  @Test func signingOutWithoutALineIsToldLater() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let old = try #require(try phone.token(session.account))
    phone.line.set(.before)
    #expect(try await phone.accounts.signOut(session.account) == .done)
    #expect(try await phone.accounts.all().isEmpty)
    #expect(try await phone.accounts.open(session.account) == nil)
    #expect(try await works(old, vyre))

    // the app is started again, still without a line, and with a phone that is locked
    let second = phone.restarted()
    second.line.set(.before)
    #expect(try await second.accounts.all().isEmpty)
    second.secrets.shut = true
    await second.accounts.wake()
    try await Task.sleep(for: .milliseconds(300))
    second.secrets.shut = false
    // the server does it and the answer is lost: asked again, and then the key is gone from the phone too
    second.line.set(.after)
    await second.accounts.wake()
    try await until("the server ended it") { try await !works(old, vyre) }
    #expect(try second.secrets.read("accounts") != nil)
    second.line.set(.none)
    await second.accounts.wake()
    try await until("the key is gone") { try second.secrets.read("accounts") == nil }
  }

  @Test func aLateGoodbyeLeavesTheNewSignInAndTheVaultAlone() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let old = try #require(try phone.token(session.account))
    phone.line.set(.answers("/v1/devices/sessions/revoke"))
    #expect(try await phone.accounts.signOut(session.account) == .done)
    try await until("the server ended it") { try await !works(old, vyre) }
    #expect(try vyre.vaultIsOpen())
    // once more without any line, so that the goodbye of this one comes after the next sign-in
    let again = try await phone.signIn(vyre)
    let middle = try #require(try phone.token(again.account))
    phone.line.set(.before)
    #expect(try await phone.accounts.signOut(again.account) == .done)
    let other = phone.restarted()
    let new = try await other.signIn(vyre)
    let now = try #require(try other.token(new.account))
    // signing in sets off the goodbye that was still waiting
    try await until("the server ended the one before") { try await !works(middle, vyre) }
    #expect(try await works(now, vyre))
    #expect(try vyre.vaultIsOpen())
    #expect(try await other.accounts.all() == [new.account])
  }

  @Test func signingInAgainEndsTheSignInBefore() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let old = try #require(try phone.token(try await phone.signIn(vyre).account))
    let new = try await phone.signIn(vyre)
    try await until("the server ended the first") { try await !works(old, vyre) }
    #expect(try await works(try #require(try phone.token(new.account)), vyre))
    #expect(try await phone.accounts.all().count == 1)
  }

  @Test func aSignOutThatCannotBeKeptChangesNothing() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    phone.secrets.shut = true
    await #expect(throws: SecretsError.self) { try await phone.accounts.signOut(session.account) }
    phone.secrets.shut = false
    #expect(try await phone.accounts.all() == [session.account])
    try await session.send("After a sign-out that failed", to: vyre.ready.threadId)
    try await until("it is sent") { try vyre.bodies().contains("After a sign-out that failed") }
  }

  /// The app dies after the sign-out is written down and before the files are gone.
  @Test(arguments: [true, false])
  func whatThePersonGaveUpIsNeverSent(signInFirst: Bool) async throws {
    let vyre = try TestVyre()
    let thread = vyre.ready.threadId
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    phone.line.set(.before)
    try await session.send("Lose this", to: thread)
    let folder = phone.root.appendingPathComponent(session.account.folderName)
    let copy = vyre.dir.appendingPathComponent("copy")
    // the phone may be writing down its first try right now, and a file that is replaced under the copy stops the copy
    try await until("the folder is copied") {
      try? FileManager.default.removeItem(at: copy)
      return (try? FileManager.default.copyItem(at: folder, to: copy)) != nil
    }
    #expect(try FileManager.default.contentsOfDirectory(atPath: copy.appendingPathComponent("unsent").path).contains { $0.hasSuffix(".json") })
    let secret = try #require(try phone.secrets.read("accounts"))
    #expect(try await phone.accounts.signOut(session.account, losingUnsent: true) == .done)
    // the Keychain and the disk as they were in between
    var list = try JSONDecoder().decode([Accounts.Kept].self, from: secret)
    list[0].leaving = true
    list[0].leftFiles = true
    // the folder first: once the Keychain says so, the phone from before may take it away at any moment
    try FileManager.default.copyItem(at: copy, to: folder)
    try phone.secrets.write("accounts", JSONEncoder().encode(list))

    let second = phone.restarted()
    if !signInFirst {
      second.line.set(.before)
      await second.accounts.wake()
      try await until("the files are gone, also without a line") { !FileManager.default.fileExists(atPath: folder.path) }
      second.line.set(.none)
    }
    let again = try await second.signIn(vyre)
    #expect(await again.allUnsent().isEmpty)
    // what is written now is not taken for something given up, also when the person signs in once more before the goodbye got through
    second.line.set(.answers("/v1/devices/sessions/revoke"))
    try await again.send("Keep this", to: thread)
    let third = try await second.signIn(vyre)
    await third.wake()
    try await until("it is sent") { try vyre.bodies().contains("Keep this") }
    #expect(try !vyre.bodies().contains("Lose this"))
  }

  @Test func signingOutDoesNotWaitForAServerThatHangs() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    await session.wake()
    _ = try await first(await session.lines(), "live") { $0 == .live }
    vyre.freeze()
    defer { vyre.thaw() }
    try await session.send("Never leaves", to: vyre.ready.threadId)
    let start = ContinuousClock.now
    #expect(try await phone.accounts.signOut(session.account, losingUnsent: true) == .done)
    #expect(ContinuousClock.now - start < .seconds(3))
  }

  /// The server says who the person is. What it says must not lead out of the folder of this account, nor into that of another Vyre.
  @Test func aServerThatLiesAboutNamesReachesNothingElse() async throws {
    let base = FileManager.default.temporaryDirectory.appendingPathComponent("liar-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: base) }
    let root = base.appendingPathComponent("vyre"), other = base.appendingPathComponent("victim/file")
    try FileManager.default.createDirectory(at: other.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data("mine".utf8).write(to: other)
    let accounts = Accounts(root: root, secrets: MemorySecrets(), transport: Liar(), sockets: TestSockets(), deviceName: "x", appVersion: "1.0.0")
    var signedIn: [Account] = []
    // the second one says it is the same person in the same Vyre as the first
    for url in ["http://127.0.0.1:9", "http://127.0.0.1:19"] {
      guard case .signedIn(let account) = try await accounts.signIn(ServerAddress(url)!, username: "a", password: "b") else {
        throw TestError(what: "not signed in")
      }
      try await #require(try await accounts.open(account)).send("for \(url)", to: "thr_1")
      signedIn.append(account)
    }
    #expect(try await accounts.all() == signedIn)
    #expect(try await accounts.signOut(signedIn[1], losingUnsent: true) == .done)
    #expect(FileManager.default.fileExists(atPath: other.path))
    #expect(try await accounts.open(signedIn[0])?.allUnsent().map(\.body) == ["for http://127.0.0.1:9"])
  }

  @Test func aVyreWithEndlessNamesIsRefusedAndLeavesNothing() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("names-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let accounts = Accounts(root: root, secrets: MemorySecrets(), transport: NamesOfLength(), sockets: TestSockets(), deviceName: "x", appVersion: "1.0.0")
    await #expect(throws: CallError.self) { try await accounts.signIn(ServerAddress("n300.example.com")!, username: "a", password: "b") }
    #expect(try await accounts.all().isEmpty)
    guard case .signedIn(let account) = try await accounts.signIn(ServerAddress("n40.example.com")!, username: "a", password: "b") else { throw TestError(what: "not signed in") }
    #expect(try await accounts.all() == [account])
  }

  @Test func filesThatWillNotGoStopOnlyTheirOwnSignIn() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("names-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let accounts = Accounts(root: root, secrets: MemorySecrets(), transport: NamesOfLength(), sockets: TestSockets(), deviceName: "x", appVersion: "1.0.0")
    let stuck = ServerAddress("n7.example.com")!, other = ServerAddress("n5.example.com")!
    guard case .signedIn(let account) = try await accounts.signIn(stuck, username: "a", password: "b") else { throw TestError(what: "not signed in") }
    try await #require(try await accounts.open(account)).send("lose this", to: "thr_1")
    await accounts.removing { _ in throw CocoaError(.fileWriteNoPermission) }
    #expect(try await accounts.signOut(account, losingUnsent: true) == .done)

    // what was given up is still on the disk: signing in there again would send it
    await #expect(throws: CocoaError.self) { try await accounts.signIn(stuck, username: "a", password: "b") }
    guard case .signedIn = try await accounts.signIn(other, username: "a", password: "b") else { throw TestError(what: "the other Vyre is shut too") }

    await accounts.removing(SafeFile.remove)
    guard case .signedIn(let again) = try await accounts.signIn(stuck, username: "a", password: "b") else { throw TestError(what: "still shut") }
    #expect(try await accounts.open(again)?.allUnsent().isEmpty == true)
  }

  @Test func theSecondStep() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let setup = try vyre.call("identity.totp_begin", [:])
    let secret = try #require(URLComponents(string: setup["setupUri"] as? String ?? "")?.queryItems?.first { $0.name == "secret" }?.value)
    _ = try vyre.call("identity.totp_confirm", ["enrolmentId": setup["enrolmentId"] ?? "", "code": vyre.code(secret, 0)])
    guard case .code(let ask) = try await phone.accounts.signIn(vyre.address, username: vyre.ready.username, password: vyre.ready.password)
    else { throw TestError(what: "no code asked") }
    #expect(try await phone.accounts.all().isEmpty)
    await #expect(throws: CallError.self) { try await phone.accounts.confirm(ask, code: "12") }
    // a code is good once, and the one of now was used to set it up
    guard case .signedIn(let account) = try await phone.accounts.confirm(ask, code: " \(vyre.code(secret, 1)) ") else {
      throw TestError(what: "not signed in")
    }
    #expect(account.name == "Dana Reyes")
  }

  @Test func aLockedPhoneIsNotSignedOutAndAReinstalledOneIs() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    _ = try await phone.signIn(vyre)
    phone.secrets.shut = true
    await #expect(throws: SecretsError.self) { try await phone.restarted().accounts.all() }
    phone.secrets.shut = false
    #expect(try await phone.restarted().accounts.all().count == 1)
    // the app was deleted: its folder is gone, the Keychain is not
    let new = Phone(root: vyre.dir.appendingPathComponent("new"), secrets: phone.secrets)
    #expect(try await new.accounts.all().isEmpty)
  }

  /// A phone that changed networks: nothing says the line is dead.
  @Test func aLineThatWentSilentIsGivenUp() async throws {
    let vyre = try TestVyre()
    let session = try await Phone(root: vyre.dir.appendingPathComponent("phone")).signIn(vyre)
    await session.wake()
    _ = try await first(await session.lines(), "live") { $0 == .live }
    vyre.freeze()
    // a silent line may only be a busy server: it is given up after 80 s, or sooner when a new one answers
    _ = try await first(await session.lines(), within: 100, "given up") { $0 == .connecting }
    vyre.thaw()
    _ = try await first(await session.lines(), within: 60, "live again") { $0 == .live }
  }
}

extension Phone {
  /// As the app keeps it, for tests that make their own calls.
  func token(_ account: Account) throws -> String? {
    try secrets.read("accounts").flatMap { try JSONDecoder().decode([Accounts.Kept].self, from: $0) }?.first { $0.account.id == account.id && $0.leaving != true }?.token
  }
}

private struct Liar: Transport {
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    let path = request.url!.path
    let body =
      path.hasSuffix("sign_in") ? #"{"data":{"status":"ok","session":{"token":"t","sessionId":"s","deviceId":"d"}}}"#
      : path.hasSuffix("whoami") ? #"{"data":{"principal":{"kind":"person","id":"p/../../victim"},"name":"N","spaceId":"s"}}"# : #"{"data":{}}"#
    let status = path.hasSuffix("chat/post") ? 503 : 200
    return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
  }
}

/// Whether the server still takes this sign-in.
private func works(_ token: String, _ vyre: TestVyre) async throws -> Bool {
  struct Me: Decodable {}
  do {
    let _: Me = try await Server(address: vyre.address, token: token, transport: WebTransport()).call("identity.whoami", [String: String]())
    return true
  } catch CallError.signedOut { return false }
}

private func until(_ what: String, _ fits: () async throws -> Bool) async throws {
  for _ in 0..<200 {
    if try await fits() { return }
    try await Task.sleep(for: .milliseconds(100))
  }
  throw TestError(what: "never: \(what)")
}

extension Accounts {
  fileprivate func removing(_ how: @escaping @Sendable (URL) throws -> Void) { remove = how }
}

/// A Vyre at n40.example.com says its person has an id of 40 letters. It never takes a message.
private struct NamesOfLength: Transport {
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    let path = request.url!.path
    let id = String(repeating: "p", count: Int(request.url!.host!.split(separator: ".")[0].dropFirst())!)
    let body =
      path.hasSuffix("sign_in")
      ? #"{"data":{"status":"ok","session":{"token":"t","deviceId":"d","sessionId":"ses_1"}}}"#
      : path.hasSuffix("whoami") ? #"{"data":{"principal":{"kind":"person","id":"\#(id)"},"name":"N","spaceId":"s"}}"# : #"{"data":{}}"#
    return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: path.hasSuffix("post") ? 503 : 200, httpVersion: nil, headerFields: nil)!)
  }
}
