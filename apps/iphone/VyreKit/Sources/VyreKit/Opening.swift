import Foundation

/// A chat that is to be started: who is in it, in which folder, on which computer.
public struct Opening: Codable, Equatable, Sendable {
  public var agentIds: [String]
  /// Set for a chat with one person and no agent.
  public var personId: String?
  /// People who can read and write in it from the start.
  public var people: [String]
  public var folderId: String?
  /// Where it runs, as `engine.placement.set` takes it. Nil lets Vyre pick.
  public var runsOn: Place?
  /// The chat is there and only its computer is still to be set.
  var threadId: String?

  public struct Place: Codable, Hashable, Sendable {
    public var target: String
    public var serverId: String?
    public var deviceId: String?
    public init(target: String, serverId: String? = nil, deviceId: String? = nil) {
      (self.target, self.serverId, self.deviceId) = (target, serverId, deviceId)
    }
  }

  public init(
    agentIds: [String], personId: String? = nil, people: [String] = [], folderId: String? = nil, runsOn: Place? = nil
  ) {
    (self.agentIds, self.personId, self.people) = (agentIds, personId, people)
    (self.folderId, self.runsOn) = (folderId, runsOn)
  }

  private static let mark = "new:"
  /// What a chat is called on the phone until the server has it.
  public static func newPlace() -> String { mark + UUID().uuidString }
  public static func isPlace(_ threadId: String) -> Bool { threadId.hasPrefix(mark) }

  /// The same key is the same chat there, so a try whose answer was lost makes no second one.
  func make(_ server: Server, key: String) async throws -> String {
    var input: [String: JSON] = [
      "kind": "chat", "agentIds": .array(agentIds.map(JSON.string)), "idempotencyKey": .string("open:" + key),
    ]
    if let folderId { input["folderId"] = .string(folderId) }
    if let personId { input["personId"] = .string(personId) }
    if !people.isEmpty { input["people"] = .array(people.map(JSON.string)) }
    let made: JSON = try await server.call("threads.start", JSON.object(input))
    let threadId = made["thread"]["threadId"].text
    guard !threadId.isEmpty, !Self.isPlace(threadId) else { throw CallError.notVyre(status: 200) }
    return threadId
  }

  func place(_ threadId: String, _ server: Server) async throws {
    guard let runsOn else { return }
    let _: JSON = try await server.call(
      "engine.placement.set",
      JSON.fields([
        "threadId": .string(threadId), "target": .string(runsOn.target), "serverId": runsOn.serverId.map(JSON.string),
        "deviceId": runsOn.deviceId.map(JSON.string),
      ]))
  }
}
