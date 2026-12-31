import Foundation

/// Where the work of one chat may go, read from `engine.placement.options`.
public struct Moving: Equatable, Sendable {
  /// Shared work stays where it is, by the server's rule.
  public let mayMove: Bool
  /// The machine its next step runs on.
  public let next: String?
  public let pinned: Bool
  let options: [String: JSON]

  public init?(_ answer: JSON) {
    guard case .object = answer else { return nil }
    mayMove = answer["private"].isTrue
    pinned = answer["pinned"].isTrue
    options = Dictionary(answer["options"].list.compactMap { one in Self.machine(one).map { ($0, one) } }) { first, _ in first }
    // a device without a name is the one this asks from; a phone runs nothing
    next = Self.machine(answer["effective"])
  }

  /// The id of the machine in `machines.list`: a computer has "device:" before its own, a server has nothing.
  public static func machine(_ target: JSON) -> String? {
    switch target["target"].text {
    case "space": "space"
    case "device": target["deviceId"].text.isEmpty ? nil : "device:" + target["deviceId"].text
    case "server": target["serverId"].text.isEmpty ? nil : target["serverId"].text
    default: nil
    }
  }

  public func offers(_ machine: String) -> Bool { options[machine]?["online"].isTrue ?? false }

  /// What `engine.placement.set` wants to hear to send a chat there.
  public static func order(_ threadId: String, to machine: String?) -> JSON {
    guard let machine else { return ["threadId": .string(threadId), "target": "auto"] }
    if machine == "space" { return ["threadId": .string(threadId), "target": "space"] }
    if machine.hasPrefix("device:") {
      return ["threadId": .string(threadId), "target": "device", "deviceId": .string(String(machine.dropFirst(7)))]
    }
    return ["threadId": .string(threadId), "target": "server", "serverId": .string(machine)]
  }

  /// The way back to how it was before a move.
  public func undo(_ threadId: String) -> JSON { Self.order(threadId, to: pinned ? next : nil) }
}
