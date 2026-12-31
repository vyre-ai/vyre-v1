import Foundation

/// Any answer of the server, read by hand where its shape depends on what was asked, and any question to it.
public indirect enum JSON: Codable, Equatable, Sendable {
  case null, bool(Bool), number(Double), string(String), array([JSON]), object([String: JSON])

  public init(from decoder: any Decoder) throws {
    let value = try decoder.singleValueContainer()
    if value.decodeNil() {
      self = .null
    } else if let it = try? value.decode(Bool.self) {
      self = .bool(it)
    } else if let it = try? value.decode(Double.self) {
      self = .number(it)
    } else if let it = try? value.decode(String.self) {
      self = .string(it)
    } else if let it = try? value.decode([JSON].self) {
      self = .array(it)
    } else {
      self = .object(try value.decode([String: JSON].self))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var value = encoder.singleValueContainer()
    switch self {
    case .null: try value.encodeNil()
    case .bool(let it): try value.encode(it)
    // a whole number goes out as one: the server refuses 5.0 where it wants 5
    case .number(let it): if let whole = Int(exactly: it) { try value.encode(whole) } else { try value.encode(it) }
    case .string(let it): try value.encode(it)
    case .array(let it): try value.encode(it)
    case .object(let it): try value.encode(it)
    }
  }

  public subscript(key: String) -> JSON {
    if case .object(let fields) = self { return fields[key] ?? .null }
    return .null
  }

  public var text: String {
    if case .string(let it) = self { return it }
    return ""
  }
  /// Nil where there is no number, so a missing one is never shown as 0.
  public var number: Double? {
    if case .number(let it) = self { return it }
    return nil
  }
  public var count: Int { number.flatMap { Int(exactly: $0.rounded()) } ?? 0 }
  public var list: [JSON] {
    if case .array(let it) = self { return it }
    return []
  }
  public var keys: Set<String> {
    if case .object(let fields) = self { return Set(fields.keys) }
    return []
  }
  /// Nothing there, or words: anything else in a place for words would not be drawn.
  public var isWords: Bool {
    switch self {
    case .null, .string: true
    default: false
    }
  }
  /// Nothing there: no value, or an empty text, list or set of fields.
  public var isEmpty: Bool {
    switch self {
    case .null: true
    case .string(let it): it.isEmpty
    case .array(let it): it.isEmpty
    case .object(let it): it.isEmpty
    default: false
    }
  }
  public var isTrue: Bool {
    if case .bool(true) = self { return true }
    return false
  }
}

extension JSON: ExpressibleByStringLiteral, ExpressibleByBooleanLiteral, ExpressibleByIntegerLiteral,
  ExpressibleByArrayLiteral, ExpressibleByDictionaryLiteral
{
  public init(stringLiteral value: String) { self = .string(value) }
  public init(booleanLiteral value: Bool) { self = .bool(value) }
  public init(integerLiteral value: Int) { self = .number(Double(value)) }
  public init(arrayLiteral elements: JSON...) { self = .array(elements) }
  public init(dictionaryLiteral elements: (String, JSON)...) { self = .object(Dictionary(elements) { $1 }) }

  /// The fields that hold something. Most calls take a field that is not there and refuse an empty one.
  public static func fields(_ all: [String: JSON?]) -> JSON {
    .object(all.compactMapValues { $0 }.filter { !$0.value.isEmpty })
  }
}
