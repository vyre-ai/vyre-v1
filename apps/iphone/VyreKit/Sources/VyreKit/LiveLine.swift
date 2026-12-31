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
  /// The server beats every 15 s: a line quiet for longer than this, when the phone comes back to it, is probably dead.
  static let quietAfter: Duration = .seconds(20)

  /// A relay ends a connection after an hour, however busy. The line is replaced before that, so there is no moment without one.
  static let oldAfter: Duration = .seconds(50 * 60)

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
  private let note: @Sendable (LineEnd) -> Void
  /// Why this app is closing the line, set before it does.
  private var ours: String?
  private var current: (any Socket)?
  private var renewing: Task<Ready?, Never>?
  private var droppedAt: ContinuousClock.Instant?
  private let quiet: Duration
  private let beatEvery: Duration
  private let silence: Duration
  private let old: Duration

  init(
    server: Server, sockets: any SocketOpener, deviceId: String, appVersion: String, epoch: Int?, quiet: Duration = LiveLine.quietAfter,
    beat: Duration = LiveLine.beat, deadAfter: Duration = LiveLine.deadAfter,
    oldAfter: Duration = LiveLine.oldAfter,
    note: @escaping @Sendable (LineEnd) -> Void = LineLog.write,
    tell: @escaping @Sendable (News) async -> Void
  ) {
    self.note = note
    self.quiet = quiet
    self.beatEvery = beat
    self.silence = deadAfter
    self.old = oldAfter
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
    if running != nil {
      if ContinuousClock.now - heard > quiet { renew("quiet for too long") }
      return
    }
    // so the first opening is measured too: coming back after the phone put the app to sleep is one
    droppedAt = .now
    running = Task { await self.run() }
  }

  /// Puts a new line in the old one's place: the new one is opened and answered first, so there is no time without one while the old one still carries.
  /// The server closes the older line of a phone by itself. What it says between the two is read again, as at every opening.
  func renew(_ why: String) {
    guard running != nil, current != nil, renewing == nil else { return }
    renewing = Task { await self.prepare(why) }
  }

  private struct Ready: Sendable {
    let socket: any Socket
    let hello: String
  }

  private func prepare(_ why: String) async -> Ready? {
    var opened: (any Socket)?
    var alarm: Task<Void, Never>?
    defer { alarm?.cancel() }
    do {
      let socket = try await connect()
      opened = socket
      alarm = Task { if (try? await Task.sleep(for: .seconds(10))) != nil { socket.close() } }
      try await socket.send(hello())
      let answer = try await socket.receive()
      if !Task.isCancelled {
        if let old = current {
          ours = why
          old.close()
        }
        return Ready(socket: socket, hello: answer)
      }
    } catch {
      note(LineEnd(who: "opening", code: 0, reason: LineEnd.name(error), openMs: nil))
    }
    opened?.close()
    renewing = nil
    return nil
  }

  private func connect() async throws -> any Socket {
    let ticket = try await server.liveTicket()
    return try await sockets.open(address(ticket))
  }

  func stop(_ why: String = "stopped") async {
    ours = why
    renewing?.cancel()
    let was = running
    running = nil
    was?.cancel()
    pause?.cancel()
    await was?.value
  }

  private func run() async {
    var ready: Ready?
    while !Task.isCancelled {
      let goOn = await once(ready)
      ready = nil
      if let next = renewing {
        ready = await next.value
        renewing = nil
        if Task.isCancelled { ready?.socket.close() } else if ready != nil { continue }
      }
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
  private func once(_ ready: Ready?) async -> Bool {
    let socket: any Socket
    do {
      if let ready { socket = ready.socket } else { socket = try await connect() }
    } catch CallError.signedOut(let refusal) {
      await tell(.signedOut(refusal))
      return false
    } catch {
      note(LineEnd(who: "opening", code: 0, reason: LineEnd.name(error), openMs: nil))
      return true
    }
    current = socket
    heard = .now
    ours = nil
    let opened = ContinuousClock.now
    let keep = Task { await self.keepAlive(socket) }
    defer {
      keep.cancel()
      socket.close()
      current = nil
    }
    return await withTaskCancellationHandler {
      do {
        if let ready {
          if let goOn = try await hear(Data(ready.hello.utf8), socket) {
            ended(socket, opened, nil)
            return goOn
          }
        } else {
          try await socket.send(hello())
        }
        while true {
          let text = try await socket.receive()
          heard = .now
          if let goOn = try await hear(Data(text.utf8), socket) {
            ended(socket, opened, nil)
            return goOn
          }
        }
      } catch {
        ended(socket, opened, error)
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
      if let droppedAt {
        note(LineEnd(who: "back", code: 0, reason: "", openMs: Self.ms(since: droppedAt)))
        self.droppedAt = nil
      }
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
    let since = ContinuousClock.now
    while !Task.isCancelled {
      try? await Task.sleep(for: beatEvery)
      if Task.isCancelled { return }
      let still = ContinuousClock.now - heard
      // a quiet line may only be a busy server: a second one is opened beside it, and it is given up when that one answers, or after twice as long
      guard still < silence * 2 else {
        ours = "nothing heard for 80 s"
        return socket.close()
      }
      if still >= silence { renew("nothing heard for 40 s") }
      if ContinuousClock.now - since >= old { renew("near the relay's hour") }
      try? await socket.send(#"{"t":"hb","seq":0}"#)
    }
  }

  private func ended(_ socket: any Socket, _ opened: ContinuousClock.Instant, _ error: (any Error)?) {
    let ms = Self.ms(since: opened)
    if droppedAt == nil { droppedAt = .now }
    if let ours {
      note(LineEnd(who: "app", code: 1000, reason: ours, openMs: ms))
    } else if let said = socket.closedWith {
      note(LineEnd(who: "server", code: said.code, reason: said.reason, openMs: ms))
    } else if let error {
      note(LineEnd(who: "network", code: 1006, reason: LineEnd.name(error), openMs: ms))
    } else {
      note(LineEnd(who: "app", code: 1000, reason: "the server's word ended it", openMs: ms))
    }
    ours = nil
  }

  private static func ms(since: ContinuousClock.Instant) -> Int {
    let age = (ContinuousClock.now - since).components
    return Int(age.seconds * 1000 + age.attoseconds / 1_000_000_000_000_000)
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
