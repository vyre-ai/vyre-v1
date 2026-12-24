import Foundation

/// The live line to one Vyre. It opens itself again for as long as it is running, and says what it hears.
public actor LiveLine {
  public enum News: Sendable {
    /// The line is open. What happened before is not repeated on it, so everything in view has to be read again.
    case open
    case closed
    /// Something changed; the server does not say what.
    case changed
    case turn(TurnNews)
    case signedOut(Refusal)
    /// The server took this phone's copy back: what is kept here has to go.
    case wipe
    /// The first word about the epoch, or a new one. It is said back at the next opening.
    case epoch(Int)
    /// The server does not speak with an app this old any more.
    case tooOld
  }
  public struct TurnNews: Sendable { let frame: TurnFrame }

  static let beat: Duration = .seconds(15)
  static let deadAfter: Duration = .seconds(40)

  private let server: Server
  private let sockets: any SocketOpener
  private let deviceId: String
  private let appVersion: String
  private var epoch: Int?
  private let tell: @Sendable (News) async -> Void
  private var running: Task<Void, Never>?
  private var pause: Task<Void, Never>?
  private var heard = ContinuousClock.now
  private var tries = 0

  init(
    server: Server, sockets: any SocketOpener, deviceId: String, appVersion: String, epoch: Int?,
    tell: @escaping @Sendable (News) async -> Void
  ) {
    self.server = server
    self.sockets = sockets
    self.deviceId = deviceId
    self.appVersion = appVersion
    self.epoch = epoch
    self.tell = tell
  }

  /// Opens the line, or tries again at once when it was waiting to: the app came to the front, or the phone has a network again.
  func start() {
    tries = 0
    pause?.cancel()
    guard running == nil else { return }
    running = Task { await self.run() }
  }

  func stop() async {
    let was = running
    running = nil
    was?.cancel()
    pause?.cancel()
    await was?.value
  }

  private func run() async {
    while !Task.isCancelled {
      let goOn = await once()
      if Task.isCancelled { return }
      await tell(.closed)
      guard goOn else {
        running = nil
        return
      }
      let most = min(30.0, pow(2, Double(tries)))
      tries += 1
      // a little chance in it, so a thousand phones do not all come back in the same second
      let rest = Task { _ = try? await Task.sleep(for: .seconds(Double.random(in: most / 2...most))) }
      pause = rest
      await withTaskCancellationHandler { await rest.value } onCancel: { rest.cancel() }
      pause = nil
    }
  }

  /// One opening, until it ends. False when trying again makes no sense.
  private func once() async -> Bool {
    let socket: any Socket
    do {
      let ticket = try await server.liveTicket()
      socket = try await sockets.open(address(ticket))
    } catch CallError.signedOut(let refusal) {
      await tell(.signedOut(refusal))
      return false
    } catch {
      return true
    }
    heard = .now
    let keep = Task { await self.keepAlive(socket) }
    defer {
      keep.cancel()
      socket.close()
    }
    return await withTaskCancellationHandler {
      do {
        try await socket.send(hello())
        while true {
          let text = try await socket.receive()
          heard = .now
          if let goOn = try await hear(Data(text.utf8), socket) { return goOn }
        }
      } catch {
        return true
      }
    } onCancel: {
      socket.close()
    }
  }

  /// Nil: go on listening. Otherwise the line is over, and it says whether to open it again.
  private func hear(_ data: Data, _ socket: any Socket) async throws -> Bool? {
    guard let frame = try? JSONDecoder().decode(Frame.self, from: data) else { return nil }
    switch frame.t {
    case "hello_ok":
      guard let ok = frame.ok else { return nil }
      if ok.mode == "purge" { return await taken(ok.epoch) }
      if ok.mode == "update_required" {
        await tell(.tooOld)
        return false
      }
      // "resync" is for apps that keep a copy of every row. This one does not, and the server still tells it what changed.
      if epoch != ok.epoch {
        epoch = ok.epoch
        await tell(.epoch(ok.epoch))
      }
      tries = 0
      await tell(.open)
    case "purge":
      return await taken(frame.epoch ?? 0)
    case "changed":
      await tell(.changed)
    case "ev":
      if let seq = frame.seq { try await socket.send(#"{"t":"ack","seq":\#(seq)}"#) }
      await tell(.changed)
    case "turn":
      if let turn = try? JSONDecoder().decode(TurnFrame.self, from: data) { await tell(.turn(TurnNews(frame: turn))) }
    default:
      break
    }
    return nil
  }

  /// A phone that has just signed in does not know the epoch yet and has nothing to wipe: it learns it from the first "no". One that knew it was sent away.
  private func taken(_ new: Int) async -> Bool {
    let knew = epoch != nil
    epoch = new
    if knew { await tell(.wipe) }
    await tell(.epoch(new))
    return true
  }

  private func keepAlive(_ socket: any Socket) async {
    while !Task.isCancelled {
      try? await Task.sleep(for: Self.beat)
      if Task.isCancelled { return }
      guard ContinuousClock.now - heard < Self.deadAfter else { return socket.close() }
      try? await socket.send(#"{"t":"hb","seq":0}"#)
    }
  }

  private func hello() throws -> String {
    let hello = Hello(hello: .init(deviceId: deviceId, appVersion: appVersion, epoch: epoch ?? 0))
    return String(decoding: try JSONEncoder().encode(hello), as: UTF8.self)
  }

  private func address(_ ticket: String) -> URL {
    var parts = URLComponents(url: server.address.url.appendingPathComponent("sync/v1/ws"), resolvingAgainstBaseURL: false)!
    parts.scheme = parts.scheme == "http" ? "ws" : "wss"
    parts.queryItems = [.init(name: "ticket", value: ticket), .init(name: "deviceClass", value: "phone")]
    return parts.url!
  }
}

private struct Frame: Decodable {
  struct Ok: Decodable {
    var mode: String
    var epoch: Int
  }
  var t: String
  var seq: Int?
  var epoch: Int?
  var ok: Ok?
}

private struct Hello: Encodable {
  struct Replica: Encodable { var entities: [String: Int] = [:] }
  struct Body: Encodable {
    var deviceId: String
    var deviceClass = "phone"
    var appVersion: String
    /// Not a hash of any server: this app keeps no copy of the rows, so it does not have to match one.
    var registryHash = "vyrekit"
    var cursor = 0
    var epoch: Int
    var replica = Replica()
  }
  var t = "hello"
  var hello: Body
}
