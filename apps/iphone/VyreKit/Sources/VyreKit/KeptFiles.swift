import Foundation

/// Files that were opened on this phone, in the account's own folder: they go with everything else the server gave.
struct KeptFiles: Sendable {
  let folder: URL
  /// The oldest make room above this.
  static let most = 300 * 1024 * 1024
  /// One read of the server.
  static let piece = 1024 * 1024

  /// Where one version of a file is kept. Its folder is named by the server's id; the file itself has a name the phone can open by its ending.
  func place(_ fileId: String, _ version: Int, _ name: String) -> URL {
    folder.appendingPathComponent("\(Question.file(fileId))-\(version)").appendingPathComponent(Self.plain(name))
  }

  /// A name from a server never leads out of its folder.
  static func plain(_ name: String) -> String {
    let bad = CharacterSet(charactersIn: "/\\:").union(.controlCharacters).union(.newlines)
    let clean = name.components(separatedBy: bad).joined(separator: " ").trimmingCharacters(in: .whitespaces)
    let short = clean.count <= 80 ? clean : String(clean.prefix(60)) + String(clean.suffix(20))
    return short.isEmpty || short.hasPrefix(".") ? "File" + short : short
  }

  func size() -> Int { all().reduce(0) { $0 + $1.size } }

  /// Makes room for what comes, oldest first.
  func makeRoom(for bytes: Int) {
    var left = size() + bytes
    for one in all().sorted(by: { $0.at < $1.at }) where left > Self.most {
      try? SafeFile.remove(one.url)
      left -= one.size
    }
  }

  private func all() -> [(url: URL, size: Int, at: Date)] {
    let keys: [URLResourceKey] = [.fileSizeKey, .contentModificationDateKey, .isRegularFileKey]
    let found = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: keys)?.allObjects as? [URL] ?? []
    return found.compactMap { url in
      guard let is_ = try? url.resourceValues(forKeys: Set(keys)), is_.isRegularFile == true else { return nil }
      return (url, is_.fileSize ?? 0, is_.contentModificationDate ?? .distantPast)
    }
  }
}

extension Session {
  /// One file, whole, on this phone. It is read again only when it has changed. `told` hears how much is here, from 0 to 1.
  public func file(
    _ fileId: String, version: Int, name: String, told: @escaping @Sendable (Double) -> Void = { _ in }
  ) async throws -> URL {
    let kept = KeptFiles(folder: keptFolder.appendingPathComponent("files"))
    let place = kept.place(fileId, version, name)
    if FileManager.default.fileExists(atPath: place.path) { return place }
    let was = keptAge
    var whole = Data()
    while true {
      let part = try await ask(
        "files.read",
        ["fileId": .string(fileId), "as": "base64", "offset": .number(Double(whole.count)), "length": .number(Double(KeptFiles.piece))])
      guard let bytes = Data(base64Encoded: part["base64"].text) else { throw CallError.notVyre(status: 200) }
      whole.append(bytes)
      let size = part["size"].count
      if size > 0 { told(min(1, Double(whole.count) / Double(size))) }
      if bytes.isEmpty || whole.count >= size { break }
      try Task.checkCancellation()
    }
    // everything was wiped while this came in: nothing of it is written
    guard was == keptAge, mayKeep else { throw CancellationError() }
    kept.makeRoom(for: whole.count)
    try SafeFile.write(whole, to: place)
    return place
  }

  /// How much of this Vyre is on the phone, in bytes. What was written and not sent is not counted.
  public func keptSize() -> Int { KeptFiles(folder: keptFolder).size() }
}
