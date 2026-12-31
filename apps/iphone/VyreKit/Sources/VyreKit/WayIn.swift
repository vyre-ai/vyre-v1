import Foundation

/// What a Vyre tells anybody who asks, before a sign-in.
public struct Team: Hashable, Sendable {
  public let address: ServerAddress
  public let name: String
  public let picture: Data?
  /// Off where people come in through their company's own sign-in.
  public let password: Bool
  /// Nobody has set it up yet.
  public let unclaimed: Bool
}

extension Accounts {
  /// Who answers at an address. Nothing of the person is sent.
  public func team(at address: ServerAddress) async throws -> Team {
    struct Options: Decodable {
      var name: String
      var password: Bool
      var unclaimed: Bool?
      var logoFileId: String?
    }
    struct Picture: Decodable { var image: String? }
    let server = Server(address: address, transport: transport)
    let options: Options = try await server.call("identity.sign_in_options", [String: String]())
    var picture: Data?
    if options.logoFileId != nil, let given: Picture = try? await server.call("spaces.image", [String: String]()) {
      picture = given.image.flatMap(Self.picture)
    }
    return Team(
      address: address, name: Self.plain(options.name) ?? address.shown, picture: picture, password: options.password,
      unclaimed: options.unclaimed == true)
  }

  /// Asks to be let in. The same key may ask again when the answer got lost, and gets the same number.
  public func knock(_ code: ScanCode, key: PhoneKey) async throws -> Knock {
    struct Claimed: Decodable {
      var scanId: String
      var state: String
      var reason: String?
      var number: String?
    }
    let input = ["secret": code.secret, "challenge": key.challenge, "deviceName": deviceName]
    let answer: Claimed
    do {
      answer = try await Server(address: code.address, transport: transport).call("identity.scan_claim", input)
    } catch let error as CallError where error.code == "auth.invalid_code" {
      throw Knock.Ended.expired
    }
    guard answer.state != "ended" else { throw Knock.Ended(rawValue: answer.reason ?? "") ?? .cancelled }
    guard let number = answer.number, number.count <= 4, number.allSatisfy({ $0.isASCII && $0.isNumber }) else { throw CallError.notVyre(status: 200) }
    return Knock(number: number, address: code.address, scanId: answer.scanId, key: key)
  }

  /// Waits until the number was typed on the computer, and signs in. `longest` is a little more than the server gives.
  public func letIn(_ knock: Knock, every pause: Duration = .seconds(1), longest: TimeInterval = 190) async throws -> Step {
    struct Status: Decodable {
      var state: String
      var reason: String?
    }
    let server = Server(address: knock.address, transport: transport)
    let end = Date().addingTimeInterval(longest)
    while Date() < end {
      do {
        let status: Status = try await server.call("identity.scan_status", ["scanId": knock.scanId])
        switch status.state {
        case "approved":
          let answer: SignInAnswer = try await server.call("identity.scan_collect", ["scanId": knock.scanId, "verifier": knock.key.word])
          return try await finish(knock.address, answer)
        case "ended": throw Knock.Ended(rawValue: status.reason ?? "") ?? .cancelled
        // it was fetched and the answer got lost: it works only once
        case "done": throw Knock.Ended.expired
        default: break
        }
      } catch let error as CallError {
        if error.code == "auth.expired" || error.code == "auth.invalid_code" { throw Knock.Ended.expired }
        guard error.passes else { throw error }
      }
      try await Task.sleep(for: pause)
    }
    throw Knock.Ended.expired
  }

  /// A name anybody could have written: one line, without letters that hide or turn the others around.
  static func plain(_ name: String) -> String? {
    let kept = name.unicodeScalars.filter { ![.control, .format, .lineSeparator, .paragraphSeparator].contains($0.properties.generalCategory) }
    let text = String(String.UnicodeScalarView(kept)).trimmingCharacters(in: .whitespacesAndNewlines)
    return text.isEmpty ? nil : String(text.prefix(60))
  }

  /// `data:image/png;base64,...`
  static func picture(_ text: String) -> Data? {
    guard text.utf8.count <= 700_000, let comma = text.firstIndex(of: ","), ["data:image/png;base64", "data:image/jpeg;base64", "data:image/webp;base64"].contains(text[..<comma])
    else { return nil }
    return Data(base64Encoded: String(text[text.index(after: comma)...]))
  }
}

extension CallError {
  var code: String? {
    switch self {
    case .busy(let it), .signedOut(let it), .vaultLocked(let it), .refused(let it): it.code
    case .unreachable, .notVyre: nil
    }
  }
}
