import XCTest

@testable import Vyre

final class MarkdownTests: XCTestCase {
    private func links(_ source: String) -> [String] {
        Markdown.inline(source).runs.compactMap { $0.link?.absoluteString }
    }

    private func words(_ source: String) -> String { String(Markdown.inline(source).characters) }

    func testAnAnswerIsLaidOutAsTheWebLaysItOut() {
        let answer = """
            ## Plan
            Two things:
            - [x] read it
            - [ ] answer it

            3. third
            4. fourth

            | Name | Due |
            |---|:--:|
            | Ann `a|b` | today |

            > [!NOTE]
            > mind this

            ---
            ```swift
            let a = 1

            ```
            """
        XCTAssertEqual(
            Markdown.blocks(answer),
            [
                .heading(2, "Plan"), .paragraph("Two things:"),
                .list(start: nil, items: [.init(text: "read it", done: true), .init(text: "answer it", done: false)]),
                .list(start: 3, items: [.init(text: "third"), .init(text: "fourth")]),
                .table(head: ["Name", "Due"], rows: [["Ann `a|b`", "today"]]),
                .quote("mind this"), .rule, .code(language: "swift", text: "let a = 1\n"),
            ])
    }

    func testCodeStillBeingWrittenIsAlreadyCode() {
        XCTAssertEqual(
            Markdown.blocks("Here:\n```\nrm -r x\n- not a list"),
            [.paragraph("Here:"), .code(language: "", text: "rm -r x\n- not a list")])
    }

    func testOnlyWebAndMailLinksCanBePressed() {
        XCTAssertEqual(links("[a](https://example.com/a) and [b](mailto:b@example.com)"),
                       ["https://example.com/a", "mailto:b@example.com"])
        XCTAssertEqual(links("[x](javascript:alert(1)) [y](file:///etc/hosts) [z](tel:123) [w](vyre://open)"), [])
        XCTAssertEqual(links("see https://example.com/page."), ["https://example.com/page"])
        XCTAssertEqual(links("`https://example.com`"), [])
    }

    func testMarkupIsNeverRunAndItemAddressesNeverShow() {
        XCTAssertEqual(words("<script>x</script> **bold**"), "<script>x</script> bold")
        XCTAssertEqual(words("see [the deal](https://ref.vyre.invalid/record/1)"), "see the deal")
        XCTAssertEqual(links("see [the deal](https://ref.vyre.invalid/record/1)"), [])
    }
}
