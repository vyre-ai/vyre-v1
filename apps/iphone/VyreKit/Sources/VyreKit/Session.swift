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

  /// Messages the person took away: they are not shown any more, also when an answer asked for before that still has them.
  private var leaving: Set<String> = []
  /// Whether anybody wrote in a chat whose row does not say it, by the time the row had then.
  private var written: [String: (at: Double, yes: Bool)] = [:]

  private let lineWatch = Watch<Line>()
  private let heardWatch = Watch<Bool>()
  private let listWatch = Watch<ChatList>()
  private var chatWatch: [String: Watch<Chat>] = [:]
  private var looks: [String: Looked] = [:]
  /// Chats that were shown before the server had them, and what they are called there.
  private var became: [String: String] = [:]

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
    var server = Server(address: account.address, token: token, transport: transport)
    server.heard = { [heardWatch] in heardWatch.tell($0) }
    self.server = server
    outbox = try Outbox(folder: folder.appendingPathComponent("unsent"))
    list = Self.read(ChatList.self, folder.appendingPathComponent("kept/list.json"))
  }

  // MARK: - what the screens watch. Each gives what is known now at once, and then every change.

  public func lines() -> AsyncStream<Line> { lineWatch.add(line) }

  /// After every call: whether the server said something.
  public func heard() -> AsyncStream<Bool> { heardWatch.add(nil) }

  public func chatList() -> AsyncStream<ChatList> {
    refreshList()
    return listWatch.add(list)
  }

  /// One question a page shows. It is asked now, and again when something changes while somebody looks.
  public func look(_ capability: String, _ input: JSON = [:], kept: Bool = true) -> AsyncStream<Look> {
    let name = Question.name(capability, input)
    if looks[name] == nil {
      let had = kept ? Self.read(KeptLook.self, lookFile(name)).flatMap { $0.question == name ? $0.answer : nil } : nil
      looks[name] = Looked(capability: capability, input: input, kept: kept, now: Look(answer: had))
    }
    ask(name)
    return looks[name]!.watch.add(looks[name]!.now)
  }

  /// Something was done here that changes what these questions answer.
  public func lookAgain(_ capabilities: String...) {
    for (name, look) in looks where !look.watch.isEmpty && (capabilities.isEmpty || capabilities.contains(look.capability)) {
      looks[name]?.askedAt = .distantPast
      ask(name)
    }
  }

  public func chat(_ asked: String) -> AsyncStream<Chat> {
    let threadId = became[asked] ?? asked
    if saved[threadId] == nil { saved[threadId] = Self.read(Saved.self, file(threadId)) }
    refresh(threadId)
    let watch = chatWatch[threadId] ?? Watch()
    chatWatch[threadId] = watch
    return watch.add(shown(threadId))
  }

  /// Starts a chat with its first message. It has a place on the phone at once and is made on the server as soon as there is a line; the id it has until then is given back.
  public func start(_ opening: Opening, saying body: String, files: [Chosen] = [], at place: String? = nil) async throws -> String {
    let threadId = place ?? Opening.newPlace()
    try await outbox.add(body, to: threadId, files: files, opening: opening)
    unsent = await outbox.unsent
    show(threadId)
    sendWaiting()
    return threadId
  }

  /// What the server calls a chat that was started here, once it has it.
  public func threadId(of place: String) -> String { became[place] ?? place }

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

  /// The phone's way to the server changed: a new line takes over from the old one, which may now lead nowhere.
  public func renew(_ why: String) async { await live?.renew(why) }

  /// The app goes to the back. What is being sent goes on for as long as the phone allows.
  public func pause(_ why: String = "paused") async {
    awake = false
    let was = live
    live = nil
    await was?.stop(why)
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

  /// Takes back a message that is still on its way.
  public func discard(_ id: String) async throws {
    try await outbox.discard(id)
    leaving.insert(id)
    sendWaiting()
  }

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

  /// Takes one of the person's own messages away, for everyone in the chat. It leaves the screen at once and is back when that fails.
  public func delete(_ message: Message) async throws {
    let (threadId, id) = (message.threadId, message.messageId)
    leaving.insert(id)
    show(threadId)
    do {
      _ = try await takenBack(message)
      let _: JSON = try await call("chat.delete_message", ["threadId": threadId, "messageId": id])
    } catch {
      leaving.remove(id)
      show(threadId)
      throw error
    }
    if var has = saved[threadId] {
      has.messages.removeAll { $0.messageId == id }
      hold(has, threadId)
    }
    refreshList()
  }

  /// Other words for one of the person's own messages. One that no agent has read yet is sent anew, so the agent reads the new words and not the old ones.
  public func edit(_ message: Message, to body: String, agentNames: [String] = [], files: [Chosen] = []) async throws {
    if try await takenBack(message) {
      try await send(body, to: message.threadId, replyTo: message.replyTo, agentNames: agentNames, files: files)
      return try await delete(message)
    }
    let was = age
    let new: OneMessage = try await call(
      "chat.edit", ["threadId": message.threadId, "messageId": message.messageId, "body": body])
    guard was == age, var has = saved[message.threadId] else { return }
    has.add(new.message)
    hold(has, message.threadId)
    show(message.threadId)
    refreshList()
  }

  /// True when the message still waited behind other work of the agent, and does not any more.
  private func takenBack(_ message: Message) async throws -> Bool {
    do {
      // While an answer is written the message may just be on its way into the queue, and the call below waits for it.
      // At other times the queue is looked at first: about a message no agent ever got that call waits five seconds for nothing.
      if !turns.all.contains(where: { $0.threadId == message.threadId && !$0.ended }) {
        let queue: JSON = try await call("engine.queue.list", ["threadId": message.threadId])
        guard queue["items"].list.contains(where: { $0["messageId"].text == message.messageId }) else { return false }
      }
      let out: JSON = try await call("engine.drop_queued", ["threadId": message.threadId, "messageId": message.messageId])
      return out["dropped"].isTrue
    } catch CallError.refused {
      return false
    }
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

  /// The same, for an answer that is read by hand.
  @discardableResult
  public func ask(_ capability: String, _ input: JSON = [:]) async throws -> JSON { try await call(capability, input) }

  // MARK: - for files that were opened

  var keptFolder: URL { folder.appendingPathComponent("kept") }
  var keptAge: Int { age }
  var mayKeep: Bool { !mustWipe && !closed }

  /// Lets go of everything the phone keeps of this Vyre. It is read again when it is looked at. What is not sent yet stays.
  public func forget() {
    wipe()
    refreshAll()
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
    await was?.stop("signed out, or signed in again")
    resend?.cancel()
    await outbox.close()
    let reads = Array(reading.values)
    for task in reads { task.cancel() }
    for task in reads { await task.value }
    heardWatch.finish()
    lineWatch.finish()
    listWatch.finish()
    for watch in chatWatch.values { watch.finish() }
    for look in looks.values { look.watch.finish() }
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

  /// A chat that was started here is on the server now.
  private func opened(_ place: String, _ threadId: String) {
    became[place] = threadId
    if saved[threadId] == nil { saved[threadId] = Saved() }
    refreshList()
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
    Task { await was?.stop("signed out by the server") }
  }

  /// Everything the server gave goes. What the person wrote and is not sent yet stays: only this phone has it.
  private func wipe() {
    age += 1
    list = nil
    saved = [:]
    fresh = []
    turns = Turns()
    (leaving, written) = ([], [:])
    mustWipe = true
    wipeDisk()
    listWatch.tell(ChatList())
    for threadId in chatWatch.keys { show(threadId) }
    for name in looks.keys {
      looks[name]?.now = Look()
      looks[name]?.askedAt = .distantPast
      looks[name]?.watch.tell(Look())
    }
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
      switch await outbox.send(
        through: server, opened: { [weak self] in await self?.opened($0, $1) }, arrived: { [weak self] in await self?.arrived($0) })
      {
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
    for (name, look) in looks where !look.watch.isEmpty { ask(name) }
  }

  /// Changes can come many times in a second while agents work; the same question is asked at most this often.
  private static let lookPause: TimeInterval = 1.5

  private func ask(_ name: String) {
    gather("look:" + name) {
      guard let look = self.looks[name] else { return }
      let wait = Self.lookPause + look.askedAt.timeIntervalSinceNow
      if wait > 0 { try? await Task.sleep(for: .seconds(min(wait, Self.lookPause))) }
      let was = self.age
      self.looks[name]?.askedAt = Date()
      var next = look.now
      do {
        next.answer = try await self.call(look.capability, look.input) as JSON
        (next.fresh, next.failed) = (true, nil)
      } catch CallError.refused(let refusal) {
        next.failed = .refused(refusal.message)
      } catch is CancellationError {
        return
      } catch {
        next.failed = .noLine
      }
      guard was == self.age, let now = self.looks[name]?.now, now != next else { return }
      self.looks[name]?.now = next
      self.looks[name]?.watch.tell(next)
      if look.kept, let answer = next.answer, answer != now.answer {
        self.keep(KeptLook(question: name, answer: answer), self.lookFile(name))
      }
    }
  }

  private func lookFile(_ name: String) -> URL { folder.appendingPathComponent("kept/looks/\(Question.file(name)).json") }

  private func refreshList() {
    gather("list") {
      let was = self.age
      guard var new: ChatList = try? await self.call("chat.recent", ["filter": "all"]) else { return }
      let empty = await self.empty(new)
      new.leaveOut { empty.contains($0.threadId) }
      guard was == self.age, new != self.list else { return }
      self.list = new
      self.listWatch.tell(new)
      self.keep(new, self.folder.appendingPathComponent("kept/list.json"))
    }
  }

  /// The chats nobody has written in. The server lists one as soon as it is made with a person.
  private func empty(_ list: ChatList) async -> Set<String> {
    var none: Set<String> = []
    for row in list.all where row.maybeEmpty(account.personId) {
      if written[row.threadId]?.at != row.lastAt {
        // without an answer it is shown: a chat with words in it must never be missing
        guard let got: JSON = try? await call("threads.get", ["threadId": row.threadId]) else { continue }
        written[row.threadId] = (row.lastAt, got["thread"]["lastMessageAt"].number != nil)
      }
      if written[row.threadId]?.yes == false { none.insert(row.threadId) }
    }
    return none
  }

  private func refresh(_ threadId: String) {
    guard !Opening.isPlace(threadId) else { return }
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

  private func show(_ threadId: String) {
    chatWatch[threadId]?.tell(shown(threadId))
    // whoever still looks at the place it had before is told where it is now
    for (place, real) in became where real == threadId { chatWatch[place]?.tell(shown(threadId)) }
  }

  private func shown(_ asked: String) -> Chat {
    let threadId = became[asked] ?? asked
    let has = saved[threadId] ?? Saved()
    let rows = Chat.rows(
      saved: leaving.isEmpty ? has.messages : has.messages.filter { !leaving.contains($0.messageId) }, unsent: unsent.filter { $0.threadId == threadId }, turns: turns.all.filter { $0.threadId == threadId })
    return Chat(threadId: threadId, rows: rows, hasOlder: has.hasOlder, fresh: fresh.contains(threadId) || Opening.isPlace(threadId))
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
