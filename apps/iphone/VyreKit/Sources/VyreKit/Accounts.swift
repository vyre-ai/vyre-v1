import Foundation
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// One person signed in to one Vyre on this phone.
public struct Account: Codable, Equatable, Identifiable, Sendable {
  public let address: ServerAddress
  public let spaceId: String
  public let personId: String
  public let name: String
  public let deviceId: String
  /// The same person in the same Vyre has the same one after signing in again, and finds the unsent messages there. The address is the only part a server cannot make up, so it comes first: no Vyre can pass for another one.
  public var id: String { "\(address.url.absoluteString) \(spaceId) \(personId)" }
  var folderName: String { SafeFile.name(id) }
}

/// Signing in, and who is signed in.
public actor Accounts {
  public enum Step: Sendable {
    case signedIn(Account)
    /// The person has a second step: ask for the code and call `confirm`.
    case code(Challenge)
  }
  public struct Challenge: Hashable, Sendable {
    let address: ServerAddress
    let id: String
  }

  struct Kept: Codable {
    var account: Account
    var token: String
    var sessionId: String
    /// Signed out here, and the server has not confirmed it yet. Kept only to tell it: a sign-in never ends there by itself.
    var leaving: Bool?
    /// Its files have to go. Until they are gone nothing in them may be shown or sent.
    var leftFiles: Bool?
  }

  private static let name = "accounts"
  let root: URL
  let secrets: any Secrets
  let transport: any Transport
  private let sockets: any SocketOpener
  let deviceName: String
  private let appVersion: String
  /// One for each account, however often it is asked for: two of them would share one folder.
  private var sessions: [String: Session] = [:]
  private var goodbyes: Task<Void, Never>?
  /// Sessions that are signed out and may still be writing.
  private var ending: [String: Task<Void, Never>] = [:]

  /// How files go; a test puts a disk here that says no.
  var remove: @Sendable (URL) throws -> Void = SafeFile.remove

  /// `root` is a folder of the app that is not cleared by the system and not copied into a backup.
  public init(
    root: URL, secrets: any Secrets, transport: any Transport = WebTransport(), sockets: any SocketOpener, deviceName: String,
    appVersion: String
  ) {
    self.root = root
    self.secrets = secrets
    self.transport = transport
    self.sockets = sockets
    self.deviceName = deviceName
    self.appVersion = appVersion
  }

  /// Everyone signed in. Throws when that cannot be read now; the app then waits for the unlock and never shows the sign-in screen for it.
  public func all() throws -> [Account] { try kept().map(\.account) }

  /// The one that opens first the next time.
  public func front(_ account: Account) throws {
    let list = try everything()
    guard let at = list.firstIndex(where: { $0.account.id == account.id && $0.leaving != true }), at > 0 else { return }
    try keep([list[at]] + list[..<at] + list[(at + 1)...])
  }

  public func signIn(_ address: ServerAddress, username: String, password: String) async throws -> Step {
    let input = ["username": username, "password": password, "deviceName": deviceName, "deviceClass": "phone"]
    return try await finish(address, Server(address: address, transport: transport).call("identity.sign_in", input))
  }

  /// The code from the person's app, or one of their recovery codes.
  public func confirm(_ challenge: Challenge, code: String) async throws -> Step {
    let input = [
      "challengeId": challenge.id, "code": code.trimmingCharacters(in: .whitespaces), "deviceName": deviceName, "deviceClass": "phone",
    ]
    let server = Server(address: challenge.address, transport: transport)
    return try await finish(challenge.address, server.call("identity.verify_second_factor", input))
  }

  func finish(_ address: ServerAddress, _ answer: SignInAnswer) async throws -> Step {
    guard let session = answer.session else {
      guard let id = answer.challengeId else { throw CallError.notVyre(status: 200) }
      return .code(Challenge(address: address, id: id))
    }
    let me: Me = try await Server(address: address, token: session.token, transport: transport).call("identity.whoami", [String: String]())
    let account = Account(
      address: address, spaceId: me.spaceId, personId: me.principal.id, name: me.name, deviceId: session.deviceId)
    // a disk takes names up to 255 bytes; an honest Vyre stays far below, and one that does not must not leave something that cannot be written or removed
    guard account.folderName.utf8.count <= 200 else { throw CallError.notVyre(status: 200) }
    await ending[account.id]?.value
    // what was given up at the last sign-out must be gone before this sign-in finds it
    try removeLeftFiles(before: account)
    // read again here: another sign-in may have ended while this one waited
    try keep(leave(account, in: everything()) + [Kept(account: account, token: session.token, sessionId: session.sessionId)])
    if let was = sessions.removeValue(forKey: account.id) { await was.end() }
    wake()
    return .signedIn(account)
  }

  /// The session of a signed-in person. Nil when they are not signed in any more.
  public func open(_ account: Account) throws -> Session? {
    if let open = sessions[account.id] { return open }
    guard let kept = try kept().first(where: { $0.account.id == account.id }) else { return nil }
    let session = try Session(
      account: kept.account, token: kept.token, folder: folder(kept.account), transport: transport, sockets: sockets,
      appVersion: appVersion)
    sessions[account.id] = session
    return session
  }

  public enum SignOut: Equatable, Sendable {
    case done
    /// These were never sent and only this phone has them. Ask the person, then call again with `losingUnsent`.
    case unsent([Unsent])
  }

  public func signOut(_ account: Account, losingUnsent: Bool = false) async throws -> SignOut {
    guard let session = try open(account) else { return .done }
    if !losingUnsent {
      let unsent = await session.closeIfNothingWaits()
      if !unsent.isEmpty { return .unsent(unsent) }
    }
    // first, and in one write: a phone that dies after this has nobody signed in, and still knows whom to tell and which files have to go
    do {
      try keep(leave(account, in: everything(), leftFiles: true))
    } catch {
      await session.reopen()
      throw error
    }
    sessions[account.id] = nil
    let end = Task {
      await session.end()
      ending[account.id] = nil
    }
    ending[account.id] = end
    await end.value
    // when the disk says no now, the next wake or sign-in does it
    try? removeLeftFiles()
    wake()
    return .done
  }

  /// The app is in front, or the phone has a network again. Finishes sign-outs: removes files that were left, and tells the servers that have not heard of it. Nobody waits for it.
  public func wake() {
    goodbyes?.cancel()
    goodbyes = Task { await sayGoodbyes() }
  }

  /// Goes on until every server has confirmed.
  private func sayGoodbyes() async {
    var tries = 0
    while !Task.isCancelled {
      try? removeLeftFiles()
      // when the Keychain is shut this is not known yet, so it is asked again later
      let left = try? everything().filter { $0.leaving == true }
      if left?.isEmpty == true { return }
      for old in left ?? [] where await sayGoodbye(old) { try? forget(old) }
      if (try? everything().contains { $0.leaving == true }) == false { return }
      let most = min(300.0, pow(2, Double(tries)))
      tries += 1
      try? await Task.sleep(for: .seconds(Double.random(in: most / 2...most)))
    }
  }

  /// True when the sign-in has ended there. Ends only this one: `identity.sign_out` would also lock the person's Vault, where they may be working on a computer by now.
  private func sayGoodbye(_ old: Kept) async -> Bool {
    struct Done: Decodable {}
    do {
      let server = Server(address: old.account.address, token: old.token, transport: transport)
      let _: Done = try await server.call("devices.sessions.revoke", ["sessionId": old.sessionId])
      return true
    } catch CallError.signedOut {
      return true
    } catch {
      return false
    }
  }

  /// Once the server knows and the files are gone.
  private func forget(_ old: Kept) throws {
    try keep(everything().filter { $0.leaving != true || $0.leftFiles == true || $0.token != old.token })
  }

  private func leave(_ account: Account, in list: [Kept], leftFiles: Bool? = nil) -> [Kept] {
    list.map {
      var one = $0
      if one.account.id == account.id {
        one.leaving = true
        one.leftFiles = leftFiles ?? one.leftFiles
      }
      return one
    }
  }

  /// Files that will not go are tried again later. They stop only a sign-in to their own account, never one to another Vyre.
  private func removeLeftFiles(before signIn: Account? = nil) throws {
    var list = try everything()
    let left = list.indices.filter { list[$0].leftFiles == true && ending[list[$0].account.id] == nil }
    if left.isEmpty { return }
    var gone = false
    for at in left {
      do {
        try remove(folder(list[at].account))
        list[at].leftFiles = nil
        gone = true
      } catch where list[at].account.id != signIn?.id {
        continue
      }
    }
    if gone { try keep(list) }
  }

  private func folder(_ account: Account) -> URL { root.appendingPathComponent(account.folderName) }

  /// iOS keeps the Keychain when an app is deleted. Without this mark in the app's own folder the app is new here, and an old sign-in must not open it.
  private var mark: URL { root.appendingPathComponent("installed") }

  /// Who is signed in.
  private func kept() throws -> [Kept] { try everything().filter { $0.leaving != true } }

  private func everything() throws -> [Kept] {
    guard FileManager.default.fileExists(atPath: mark.path) else { return [] }
    guard let data = try secrets.read(Self.name) else { return [] }
    return try JSONDecoder().decode([Kept].self, from: data)
  }

  private func keep(_ list: [Kept]) throws {
    if list.isEmpty { try secrets.remove(Self.name) } else { try secrets.write(Self.name, JSONEncoder().encode(list)) }
    if !FileManager.default.fileExists(atPath: mark.path) { try SafeFile.write(Data(), to: mark) }
  }
}

struct SignInAnswer: Decodable {
  struct Session: Decodable {
    var token: String
    var sessionId: String
    var deviceId: String
  }
  var status: String
  var session: Session?
  var challengeId: String?
}

private struct Me: Decodable {
  var principal: Party
  var name: String
  var spaceId: String
}
