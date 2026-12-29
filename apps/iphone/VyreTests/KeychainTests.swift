import VyreKit
import XCTest

/// The phone's own store for the sign-in. It only exists on Apple systems, so the package's Linux tests can not reach it.
final class KeychainTests: XCTestCase {
    private let secrets = KeychainSecrets(service: "run.vyre.app.tests")

    override func tearDown() {
        try? secrets.remove("probe")
    }

    func testWhatIsWrittenCanBeReadReplacedAndRemoved() throws {
        try secrets.remove("probe")
        XCTAssertNil(try secrets.read("probe"))
        try secrets.write("probe", Data("first".utf8))
        XCTAssertEqual(try secrets.read("probe"), Data("first".utf8))
        try secrets.write("probe", Data("second".utf8))
        XCTAssertEqual(try KeychainSecrets(service: "run.vyre.app.tests").read("probe"), Data("second".utf8))
        try secrets.remove("probe")
        XCTAssertNil(try secrets.read("probe"))
        try secrets.remove("probe")
    }
}
