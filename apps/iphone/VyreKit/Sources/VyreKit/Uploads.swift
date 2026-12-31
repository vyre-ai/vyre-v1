import Foundation

/// A file the person picked, as it is now.
public struct Chosen: Sendable {
  /// What the server takes inside the call from a person; above it the bytes go to an upload address first.
  static let inline = 256 * 1024
  /// The most a Vyre takes as one file.
  public static let most = 25 * 1024 * 1024

  public let name: String
  public let mime: String
  public let data: Data
  /// Set for a file that is in Files already: it only goes along, and nothing is sent there again.
  public let fileId: String?

  public init(name: String, mime: String, data: Data = Data(), fileId: String? = nil) {
    (self.name, self.mime, self.data, self.fileId) = (name, mime, data, fileId)
  }
}

/// A file of a message on its way.
public struct Attached: Codable, Equatable, Sendable {
  public let name: String
  public let mime: String
  /// Set once it is in Files.
  var fileId: String?
}

/// Puts a file into the person's Files, the way the web app does before it posts.
enum Uploads {
  private static let name = "Chat uploads"

  /// "Chat uploads" in the person's own files, made the first time.
  static func folder(_ server: Server) async throws -> String {
    struct Nothing: Encodable {}
    struct Tree: Decodable {
      struct Root: Decodable { var key: String; var folderId: String? }
      var roots: [Root]
    }
    struct In: Encodable { var section = "personal"; var folder: String }
    struct Listed: Decodable {
      struct Folder: Decodable { var folderId: String; var name: String }
      var folders: [Folder]
    }
    struct Make: Encodable { var parentId: String; var name: String; var idempotencyKey: String }
    struct Made: Decodable {
      struct Folder: Decodable { var folderId: String }
      var folder: Folder
    }
    let tree: Tree = try await server.call("files.tree", Nothing())
    guard let root = tree.roots.first(where: { $0.key == "personal" })?.folderId else {
      throw CallError.refused(Refusal(status: 0, code: "phone.no_files", message: "Your Vyre has no place to keep this file."))
    }
    let listed: Listed = try await server.call("files.list", In(folder: root))
    if let have = listed.folders.first(where: { $0.name == name }) { return have.folderId }
    let made: Made = try await server.call(
      "files.folder.create", Make(parentId: root, name: name, idempotencyKey: "chat-uploads:\(root)"))
    return made.folder.folderId
  }

  /// The same key is the same file there, so a try whose answer was lost does not store it twice.
  static func store(_ data: Data, _ file: Attached, in folder: String, key: String, _ server: Server) async throws -> String {
    struct Content: Encodable { var base64: String?; var blobId: String? }
    struct Create: Encodable { var folderId: String; var name: String; var mime: String; var content: Content; var idempotencyKey: String }
    struct Created: Decodable {
      struct File: Decodable { var fileId: String }
      var file: File
    }
    var content = Content()
    if data.count <= Chosen.inline {
      content.base64 = data.base64EncodedString()
    } else {
      struct Ask: Encodable { var size: Int; var mime: String }
      struct Slot: Decodable { var blobId: String; var url: String }
      let slot: Slot = try await server.call("files.upload_url", Ask(size: data.count, mime: file.mime))
      try await server.put(slot.url, data)
      content.blobId = slot.blobId
    }
    // a name that is taken gets (2), (3), as on the computer
    var n = 1
    while true {
      do {
        let made: Created = try await server.call(
          "files.create",
          Create(
            folderId: folder, name: numbered(file.name, n), mime: file.mime, content: content,
            idempotencyKey: "\(key):\(n)"))
        return made.file.fileId
      } catch CallError.refused(let refusal) where refusal.code == "validation.duplicate" && n < 20 {
        n += 1
      }
    }
  }

  private static func numbered(_ name: String, _ n: Int) -> String {
    if n == 1 { return name }
    guard let dot = name.lastIndex(of: "."), dot != name.startIndex else { return "\(name) (\(n))" }
    return "\(name[..<dot]) (\(n))\(name[dot...])"
  }
}
