import XCTest
@testable import Vyre

final class AppInfoTests: XCTestCase {
    func testVersionLineNamesVersionAndBuild() {
        XCTAssertEqual(AppInfo.versionLine(version: "2.0.0", build: "41"), "Version 2.0.0 (41)")
    }

    func testTheBuiltAppCarriesAVersionAndABuild() {
        XCTAssertFalse(AppInfo.versionLine.contains("?"), AppInfo.versionLine)
    }
}
