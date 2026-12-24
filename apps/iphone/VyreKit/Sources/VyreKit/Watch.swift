import Foundation

/// Everyone who looks at one value. Each gets the newest; one that is slow skips what is already old.
struct Watch<Value: Sendable> {
  private final class Lookers: @unchecked Sendable {
    private let lock = NSLock()
    private var all: [UUID: AsyncStream<Value>.Continuation] = [:]
    func change<T>(_ work: (inout [UUID: AsyncStream<Value>.Continuation]) -> T) -> T {
      lock.lock()
      defer { lock.unlock() }
      return work(&all)
    }
  }
  private let lookers = Lookers()

  var isEmpty: Bool { lookers.change { $0.isEmpty } }

  func add(_ now: Value?) -> AsyncStream<Value> {
    let (stream, to) = AsyncStream.makeStream(of: Value.self, bufferingPolicy: .bufferingNewest(1))
    let id = UUID()
    lookers.change { $0[id] = to }
    to.onTermination = { [lookers] _ in _ = lookers.change { $0.removeValue(forKey: id) } }
    if let now { to.yield(now) }
    return stream
  }

  func tell(_ value: Value) { for to in lookers.change({ Array($0.values) }) { to.yield(value) } }
  func finish() { for to in lookers.change({ Array($0.values) }) { to.finish() } }
}
