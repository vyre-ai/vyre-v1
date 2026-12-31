import SwiftUI
import VyreKit

/// A folder as far as a chat needs it.
struct FolderRef: Hashable {
    let id: String
    let name: String
}

/// How the page for something new opens.
struct NewStart: Hashable {
    var agentId: String?
    var folder: FolderRef?
    /// A file that goes along, already in Files.
    var fileId: String?
    var fileName: String?
    /// Opens on the making of a new agent.
    var making = false
    /// The plus on Home: what is typed there goes on in the one chat with the person's own assistant.
    var home = false
}

/// One of the computers a private chat can run on.
struct RunsOn: Hashable, Identifiable {
    let id: String
    let name: String
    let place: Opening.Place

    /// From `machines.list`: the person's own computers and the server of this Space, only those that answer now.
    init?(_ machine: JSON) {
        guard machine["online"].isTrue, !machine["draining"].isTrue else { return nil }
        id = machine["machineId"].text
        name = machine.machineName
        if machine["kind"].text == "space" {
            place = .init(target: "space")
        } else if machine["mine"].isTrue, id.hasPrefix("device:") {
            place = .init(target: "device", deviceId: String(id.dropFirst(7)))
        } else if machine["mine"].isTrue {
            place = .init(target: "server", serverId: id)
        } else {
            return nil
        }
    }
}
