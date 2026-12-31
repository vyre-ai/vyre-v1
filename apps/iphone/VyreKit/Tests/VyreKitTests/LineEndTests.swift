import XCTest
@testable import VyreKit

final class LineEndTests: XCTestCase {
  func testAnEndingNeverCarriesTheAddress() {
    let error = NSError(
      domain: NSURLErrorDomain, code: -1005,
      userInfo: [NSURLErrorFailingURLStringErrorKey: "wss://x/sync/v1/ws?ticket=secret", NSLocalizedDescriptionKey: "ticket=secret"])
    let end = LineEnd(who: "network", code: 1006, reason: LineEnd.name(error), openMs: 42)
    XCTAssertEqual(end.line, "line.closed who=network code=1006 openMs=42 reason=NSURLErrorDomain -1005")
    XCTAssertFalse(end.line.contains("secret"))
  }
}
