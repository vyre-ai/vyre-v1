import Foundation
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// The calls of one Vyre, with or without a sign-in.
public struct Server: Sendable {
  public let address: ServerAddress
  let token: String?
  let transport: any Transport
  /// Told after each call whether this Vyre said something, a "no" included.
  var heard: (@Sendable (Bool) -> Void)?

  public init(address: ServerAddress, token: String? = nil, transport: any Transport) {
    self.address = address
    self.token = token
    self.transport = transport
  }

  public func call<Out: Decodable>(_ capability: String, _ input: some Encodable, as _: Out.Type = Out.self) async throws -> Out {
    try await post("v1/" + capability.replacingOccurrences(of: ".", with: "/"), JSONEncoder().encode(input))
  }

  /// Bytes to a one-time upload address this Vyre gave out. The address is never followed anywhere else.
  func put(_ address: String, _ bytes: Data) async throws {
    guard address.hasPrefix("/"), !address.hasPrefix("//"), let url = URL(string: self.address.url.absoluteString + address)  // the server address has no path of its own
    else { throw CallError.notVyre(status: 200) }
    var request = URLRequest(url: url)
    request.httpMethod = "PUT"
    request.httpBody = bytes
    request.setValue("application/octet-stream", forHTTPHeaderField: "content-type")
    if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization") }
    let response: HTTPURLResponse
    do {
      response = try await transport.send(request).1
    } catch {
      if Task.isCancelled { throw CancellationError() }
      throw CallError.unreachable
    }
    guard response.statusCode < 300 else { throw CallError.notVyre(status: response.statusCode) }
  }

  /// A one-time ticket that opens the live socket. The sign-in itself never goes into an address, because addresses end up in logs.
  func liveTicket() async throws -> String {
    struct Ticket: Decodable { var ticket: String }
    let given: Ticket = try await post("sync/v1/ticket", Data())
    return given.ticket
  }

  private func post<Out: Decodable>(_ path: String, _ body: Data) async throws -> Out {
    do {
      let out: Out = try await exchange(path, body)
      heard?(true)
      return out
    } catch let error as CallError {
      switch error {
      case .unreachable, .notVyre: heard?(false)
      default: heard?(true)
      }
      throw error
    }
  }

  private func exchange<Out: Decodable>(_ path: String, _ body: Data) async throws -> Out {
    var request = URLRequest(url: address.url.appendingPathComponent(path))
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "content-type")
    if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization") }
    let data: Data
    let response: HTTPURLResponse
    do {
      (data, response) = try await transport.send(request)
    } catch {
      // a call this app gave up itself is not a broken line
      if Task.isCancelled { throw CancellationError() }
      throw CallError.unreachable
    }
    let status = response.statusCode
    if status == 200 {
      let read = { try? JSONDecoder().decode(Answer<Out>.self, from: $0) }
      if let answer = read(data) ?? read(HalfLetters.mended(data)) { return answer.data }
    }
    guard status != 200, let said = try? JSONDecoder().decode(ErrorBody.self, from: data).error else {
      throw CallError.notVyre(status: status)
    }
    let refusal = Refusal(status: status, code: said.code, message: said.message, reason: said.details?.reason)
    if status == 401 { throw refusal.reason == "vault_locked" ? CallError.vaultLocked(refusal) : CallError.signedOut(refusal) }
    throw status >= 500 || [408, 425, 429].contains(status) ? CallError.busy(refusal) : CallError.refused(refusal)
  }
}

private struct Answer<Out: Decodable>: Decodable { var data: Out }

private struct ErrorBody: Decodable {
  struct Said: Decodable {
    var code: String
    var message: String
    var details: Details?

    private enum Key: CodingKey { case code, message, details }
    init(from decoder: any Decoder) throws {
      let box = try decoder.container(keyedBy: Key.self)
      code = try box.decode(String.self, forKey: .code)
      message = (try? box.decode(String.self, forKey: .message)) ?? ""
      details = try? box.decode(Details.self, forKey: .details)
    }
  }
  struct Details: Decodable { var reason: String? }
  var error: Said
}
