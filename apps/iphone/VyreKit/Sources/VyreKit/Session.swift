import Foundation

/// One signed-in person: their chat list, their chats, what is on its way out, and the live line. This is what the screens talk to.
public actor Session {
  public enum Line: Equatable, Sendable {
    /// The app is not in front.
    case paused
    /// No live line now. What is shown may be old.
    case connecting
    case live
    /// The person has to sign in again. What was sent stays and goes out after that.
    case signedOut(Refusal)
    /// This Vyre wants a newer app.
    case tooOld
  }

  public nonisolated let account: Account
  private let folder: URL
  private let transport: any Transport
  private let sockets: any SocketOpener
  private let appVersion: String
  private let outbox: Outbox
  private let server: Server
  private var live: LiveLine?

  private var line = Line.paused
  private var list: ChatList?
  private var saved: [String: Saved] = [:]
  private var fresh: Set<String> = []
  private var turns = Turns()
  private var unsent: [Unsent] = []

  private let lineWatch = Watch<Line>()
  private let listWatch = Watch<ChatList>()
  private var chatWatch: [String: Watch<Chat>] = [:]

  private var reading: [String: Task<Void, Never>] = [:]
  private var again: Set<String> = []
  private var resend: Task<Void, Never>?
  private var resendTries = 0
  /// Goes up when what is kept has to go, so an answer asked for before that is not kept after it.
  private var age = 0
  private var mustWipe = false
  private var closed = false
  /// The app is in front, or was woken to do something.
  private var awake = false

  init(account: Account, token: String, folder: URL, transport: any Transport, sockets: any SocketOpener, appVersion: String) throws {
    self.account = account
    self.folder = folder
    self.transport = transport
    self.sockets = sockets
    self.appVersion = appVersion
    server = Server(address: account.address, token: token, transport: transport)
    outbox = try Outbox(folder: folder.appendingPathComponent("unsent"))
    list = Self.read(ChatList.self, folder.appendingPathComponent("kept/list.json"))
  }

  // MARK: - what the screens watch. Each gives what is known now at once, and then every change.

  public func lines() -> AsyncStream<Line> { lineWatch.add(line) }

  public func chatList() -> AsyncStream<ChatList> {
    refreshList()
    return listWatch.add(list)
  }

  public func chat(_ threadId: String) -> AsyncStream<Chat> {
    if saved[threadId] == nil { saved[threadId] = Self.read(Saved.self, file(threadId)) }
    refresh(threadId)
    let watch = chatWatch[threadId] ?? Watch()
    chatWatch[threadId] = watch
    return watch.add(shown(threadId))
  }

  /// Everything still on its way out, in all chats.
  public func allUnsent() async -> [Unsent] {
    let items = await outbox.unsent
    let there = shownAsSent
    return items.filter { !there.contains($0.id) }
  }

  /// The live line can bring a message before the answer to its own sending is here.
  private var shownAsSent: Set<String> { Set(saved.values.flatMap { $0.messages.map(\.messageId) }) }

  // MARK: - the app comes and goes

  /// The app is in front, or the phone has a network again.
  public func wake() async {
    awake = true
    wipeDisk()
    unsent = await outbox.unsent
    await outbox.onChange { [weak self] items in await self?.outboxChanged(items) }
    // it may have gone to the back again while this waited
    guard awake, !closed else { return }
    if case .signedOut = line { return }
    if line == .paused { show(.connecting) }
    if live == nil {
      live = LiveLine(
        server: server, sockets: sockets, deviceId: account.deviceId, appVersion: appVersion,
        epoch: Self.read(Int.self, folder.appendingPathComponent("epoch.json"))
      ) { [weak self] news in await self?.hear(news) }
    }
    await live?.start()
    resendTries = 0
    sendWaiting()
  }

  /// The app goes to the back. What is being sent goes on for as long as the phone allows.
  public func pause() async {
    awake = false
    let was = live
    live = nil
    await was?.stop()
    if case .signedOut = line { return }
    if !awake { show(.paused) }
  }

  // MARK: - what the person does

  /// Returns as soon as the message is safe on the phone. Throws when it could not be kept; the words then have to stay in the box.
  @discardableResult
  public func send(
    _ body: String, to threadId: String, replyTo: String? = nil, mentions: [Party] = [], agentNames: [String] = [],
    files: [Chosen] = []
  ) async throws -> Unsent {
    let item = try await outbox.add(
      body, to: threadId, replyTo: replyTo, mentions: mentions, agentNames: agentNames, files: files)
    unsent = await outbox.unsent
    show(threadId)
    sendWaiting()
    return item
  }

  public func sendAnyway(_ id: String) async throws {
    try await outbox.sendAnyway(id)
    sendWaiting()
  }

  @discardableResult
  public func discard(_ id: String) async throws -> Bool { try await outbox.discard(id) }

  /// One page further back.
  public func older(_ threadId: String) async throws {
    guard let first = saved[threadId]?.messages.first else { return refresh(threadId) }
    let was = age
    let page: MessagePage = try await call("chat.messages.list", Page(threadId: threadId, before: first.threadSeq))
    // the beginning moved while this was asked: the page would leave a hole
    guard was == age, saved[threadId]?.messages.first?.messageId == first.messageId else { return }
    saved[threadId]?.older(page)
    show(threadId)
  }

  /// The person has seen the chat up to this message.
  public func seen(_ message: Message) async throws {
    struct Read: Encodable { var threadId: String; var upto: Int }
    struct Done: Decodable {}
    let _: Done = try await call("threads.mark_read", Read(threadId: message.threadId, upto: message.threadSeq))
    refreshList()
  }

  /// Puts one sign on a message, or takes it back.
  public func react(_ message: Message, _ emoji: String, on: Bool) async throws {
    struct React: Encodable { var threadId: String; var messageId: String; var emoji: String; var remove: Bool }
    struct Done: Decodable { var reactions: [Reaction] }
    let was = age
    let done: Done = try await call(
      "chat.react", React(threadId: message.threadId, messageId: message.messageId, emoji: emoji, remove: !on))
    // the chat was wiped meanwhile: nothing of it comes back
    guard was == age else { return }
    saved[message.threadId]?.react(message.messageId, done.reactions)
    show(message.threadId)
    refresh(message.threadId)
  }

  /// Any other call, with this sign-in.
  public func call<Out: Decodable & Sendable>(_ capability: String, _ input: some Encodable & Sendable) async throws -> Out {
    do {
      return try await server.call(capability, input)
    } catch CallError.signedOut(let refusal) {
      await signedOut(refusal)
      throw CallError.signedOut(refusal)
    }
  }

  // MARK: - for Accounts

  /// Takes no more messages, unless some still wait: then they come back and nothing has changed.
  func closeIfNothingWaits() async -> [Unsent] { await outbox.closeIfEmpty(there: shownAsSent) }

  /// The sign-out could not be written down, so the person is still here.
  func reopen() async { await outbox.reopen() }

  /// It is over: signed out, or signed in again and a new session takes its place. When this returns nothing of it writes any more.
  func end() async {
    closed = true
    age += 1
    let was = live
    live = nil
    await was?.stop()
    resend?.cancel()
    await outbox.close()
    let reads = Array(reading.values)
    for task in reads { task.cancel() }
    for task in reads { await task.value }
    lineWatch.finish()
    listWatch.finish()
    for watch in chatWatch.values { watch.finish() }
  }

  // MARK: - what comes in

  private func hear(_ news: LiveLine.News) async {
    guard !closed else { return }
    switch news {
    case .open:
      show(.live)
      refreshAll()
      resendTries = 0
      sendWaiting()
    case .closed:
      if line == .live { show(.connecting) }
    case .changed:
      refreshAll()
    case .turn(let news):
      let missing = turns.hear(news.frame, at: Date())
      if let threadId = missing { fill(threadId) }
      guard let threadId = news.frame.delta.threadId else { return }
      show(threadId)
      if news.frame.delta.kind == "final" { refresh(threadId) }
    case .epoch(let epoch):
      try? SafeFile.write(JSONEncoder().encode(epoch), to: folder.appendingPathComponent("epoch.json"))
    case .wipe:
      wipe()
    case .signedOut(let refusal):
      await signedOut(refusal)
    case .tooOld:
      show(.tooOld)
    }
  }

  private func outboxChanged(_ items: [Unsent]) {
    let touched = Set(unsent.map(\.threadId)).union(items.map(\.threadId))
    unsent = items
    for threadId in touched { show(threadId) }
  }

  private func arrived(_ message: Message) {
    guard !closed else { return }
    // only into a chat that is held; into an empty one it would look like the whole chat
    if var has = saved[message.threadId] {
      has.add(message)
      hold(has, message.threadId)
    }
    refresh(message.threadId)
    refreshList()
  }

  private func signedOut(_ refusal: Refusal) async {
    guard !closed else { return }
    if case .signedOut = line { return }
    show(.signedOut(refusal))
    wipe()
    let was = live
    live = nil
    // not waited for: this may be called from the line itself
    Task { await was?.stop() }
  }

  /// Everything the server gave goes. What the person wrote and is not sent yet stays: only this phone has it.
  private func wipe() {
    age += 1
    list = nil
    saved = [:]
    fresh = []
    turns = Turns()
    mustWipe = true
    wipeDisk()
    listWatch.tell(ChatList())
    for threadId in chatWatch.keys { show(threadId) }
  }

  /// Tried again at the next wake when the disk said no; until then nothing new is kept.
  private func wipeDisk() {
    guard mustWipe, (try? SafeFile.remove(folder.appendingPathComponent("kept"))) != nil else { return }
    mustWipe = false
  }

  // MARK: - sending

  private func sendWaiting() {
    guard !closed else { return }
    if case .signedOut = line { return }
    let before = resend
    before?.cancel()
    resend = Task { await self.sendUntilDone() }
  }

  private func sendUntilDone() async {
    while !Task.isCancelled {
      switch await outbox.send(through: server, arrived: { [weak self] in await self?.arrived($0) }) {
      case .done: return
      case .signedOut(let refusal): return await signedOut(refusal)
      case .later:
        let most = min(60.0, pow(2, Double(resendTries)))
        resendTries += 1
        try? await Task.sleep(for: .seconds(Double.random(in: most / 2...most)))
      }
    }
  }

  // MARK: - reading again. One question at a time for each thing; what changes meanwhile is asked once more after it.

  private func refreshAll() {
    refreshList()
    for (threadId, watch) in chatWatch where !watch.isEmpty { refresh(threadId) }
  }

  private func refreshList() {
    gather("list") {
      let was = self.age
      guard let new: ChatList = try? await self.call("chat.recent", ["filter": "all"]), was == self.age else { return }
      guard new != self.list else { return }
      self.list = new
      self.listWatch.tell(new)
      self.keep(new, self.folder.appendingPathComponent("kept/list.json"))
    }
  }

  private func refresh(_ threadId: String) {
    gather(threadId) {
      let (was, asked) = (self.age, Date())
      guard let new: MessagePage = try? await self.call("chat.messages.list", Page(threadId: threadId)), was == self.age else { return }
      var has = self.saved[threadId] ?? Saved()
      has.newest(new)
      self.hold(has, threadId)
      self.fresh.insert(threadId)
      self.turns.settle(Set(new.messages.map(\.messageId)), askedAt: asked)
      self.show(threadId)
      // not waited for: a late answer about who is writing must not keep the next messages waiting
      self.fill(threadId)
    }
  }

  private func fill(_ threadId: String) {
    gather("turns:" + threadId) {
      let (was, asked) = (self.age, Date())
      guard let now: WritingNow = try? await self.call("engine.live_turns", ["threadId": threadId]), was == self.age else { return }
      self.turns.fill(threadId, now, askedAt: asked, at: Date())
      self.show(threadId)
    }
  }

  private func gather(_ name: String, _ work: @escaping () async -> Void) {
    guard !closed else { return }
    if case .signedOut = line { return }
    guard reading[name] == nil else {
      again.insert(name)
      return
    }
    reading[name] = Task {
      repeat {
        again.remove(name)
        await work()
      } while again.contains(name) && !Task.isCancelled
      reading[name] = nil
    }
  }

  // MARK: - showing and keeping

  private func show(_ new: Line) {
    guard new != line else { return }
    line = new
    lineWatch.tell(new)
  }

  private func show(_ threadId: String) { chatWatch[threadId]?.tell(shown(threadId)) }

  private func shown(_ threadId: String) -> Chat {
    let has = saved[threadId] ?? Saved()
    let rows = Chat.rows(
      saved: has.messages, unsent: unsent.filter { $0.threadId == threadId }, turns: turns.all.filter { $0.threadId == threadId })
    return Chat(threadId: threadId, rows: rows, hasOlder: has.hasOlder, fresh: fresh.contains(threadId))
  }

  private func file(_ threadId: String) -> URL {
    folder.appendingPathComponent("kept/chat-" + SafeFile.name(threadId) + ".json")
  }

  /// Written down in the same step: the app may be closed before the next answer is here.
  private func hold(_ new: Saved, _ threadId: String) {
    guard new != saved[threadId] else { return }
    saved[threadId] = new
    keep(new.lastPage, file(threadId))
  }

  /// A copy to show at the next start. When it cannot be written the next start is slower, nothing more.
  private func keep(_ value: some Encodable, _ file: URL) {
    guard !mustWipe, !closed else { return }
    try? SafeFile.write(JSONEncoder().encode(value), to: file)
  }

  private static func read<Value: Decodable>(_: Value.Type, _ file: URL) -> Value? {
    (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Value.self, from: $0) }
  }
}

private struct Page: Encodable, Sendable {
  var threadId: String
  var before: Int?
  var limit = 50
}
