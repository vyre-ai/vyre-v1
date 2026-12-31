import Foundation

/// The blocks of a message, read the way the web app reads them (ui/src/stream/markdown.ts). What an agent wrote is
/// only ever text: nothing here runs, loads a picture or builds a page from it.
enum Block: Equatable {
    case paragraph(String)
    case heading(Int, String)
    case list(start: Int?, items: [Item])
    case quote(String)
    case code(language: String, text: String)
    case table(head: [String], rows: [[String]])
    case rule

    struct Item: Equatable {
        var text: String
        /// A checklist line: true ticked, false open; nil a plain line.
        var done: Bool?
    }
}

enum Markdown {
    static func blocks(_ source: String) -> [Block] {
        var blocks: [Block] = []
        var paragraph: [String] = []
        var quote: [String] = []
        var items: [Block.Item] = []
        var start: Int?

        func end() {
            if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: "\n"))) }
            if !items.isEmpty { blocks.append(.list(start: start, items: items)) }
            if !quote.isEmpty {
                // "> [!NOTE]" marks a note on the web; the mark itself is not words.
                if let first = quote.first, let mark = first.firstMatch(of: /^\[!\w+\+?\]\s*/) {
                    quote[0] = String(first[mark.range.upperBound...])
                    if quote[0].isEmpty { quote.removeFirst() }
                }
                blocks.append(.quote(quote.joined(separator: "\n")))
            }
            paragraph = []
            items = []
            quote = []
        }

        let lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var i = 0
        while i < lines.count {
            let line = lines[i]
            i += 1
            if let fence = line.wholeMatch(of: /\x20{0,3}(`{3,}|~{3,})\s*([\w+#.\-]*)\s*/) {
                end()
                let mark = fence.1
                var body: [String] = []
                // A fence still open (the answer is being written) takes everything after it.
                while i < lines.count {
                    let inner = lines[i]
                    i += 1
                    let trimmed = inner.trimmingCharacters(in: .whitespaces)
                    if trimmed.hasPrefix(mark) && trimmed.allSatisfy({ $0 == mark.first }) { break }
                    body.append(inner)
                }
                blocks.append(.code(language: String(fence.2), text: body.joined(separator: "\n")))
            } else if line.trimmingCharacters(in: .whitespaces).isEmpty {
                end()
            } else if line.wholeMatch(of: /\x20{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})/) != nil {
                end()
                blocks.append(.rule)
            } else if let heading = line.wholeMatch(of: /\x20{0,3}(#{1,6})\s+(.*?)\s*#*\s*/) {
                end()
                blocks.append(.heading(heading.1.count, String(heading.2)))
            } else if line.contains("|"), i < lines.count, isSeparator(lines[i], columns: cells(line).count) {
                end()
                let head = cells(line)
                var rows: [[String]] = []
                i += 1
                while i < lines.count, lines[i].contains("|") {
                    let row = cells(lines[i])
                    rows.append((0..<head.count).map { $0 < row.count ? row[$0] : "" })
                    i += 1
                }
                blocks.append(.table(head: head, rows: rows))
            } else if let marked = line.wholeMatch(of: /\s*(?:([\-*+])|(\d{1,9})[.)])\s+(.*)/) {
                let number = marked.2.flatMap { Int($0) }
                if !paragraph.isEmpty || !quote.isEmpty || (!items.isEmpty && (start == nil) != (number == nil)) { end() }
                if items.isEmpty { start = number }
                var text = String(marked.3)
                var done: Bool?
                if let box = text.firstMatch(of: /^\[([ xX])\]\s+/) {
                    done = box.1 != " "
                    text = String(text[box.range.upperBound...])
                }
                items.append(Block.Item(text: text, done: done))
            } else if let quoted = line.wholeMatch(of: /\x20{0,3}>\s?(.*)/) {
                if !paragraph.isEmpty || !items.isEmpty { end() }
                quote.append(String(quoted.1))
            } else if !items.isEmpty, line.hasPrefix(" ") {
                items[items.count - 1].text += "\n" + line.trimmingCharacters(in: .whitespaces)
            } else {
                if !items.isEmpty || !quote.isEmpty { end() }
                paragraph.append(line)
            }
        }
        end()
        return blocks
    }

    /// The words of one block with bold, italic, code, struck words and links. Only web and mail links can be pressed.
    static func inline(_ source: String) -> AttributedString {
        // An item's own address is never words a person reads; the web app shows its name in its place.
        let shown = source
            .replacing(/\[([^\]]*)\]\(https:\/\/ref\.vyre\.invalid\/[^)]*\)/) { String($0.1) }
            .replacing(/https:\/\/ref\.vyre\.invalid\/[^\s)\]]*/, with: "")
        let options = AttributedString.MarkdownParsingOptions(
            interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)
        var text = (try? AttributedString(markdown: shown, options: options)) ?? AttributedString(shown)
        linkAddresses(&text)
        for run in text.runs {
            if let link = run.link, !["http", "https", "mailto"].contains(link.scheme?.lowercased() ?? "") {
                text[run.range].link = nil
            }
            if run.imageURL != nil { text[run.range].imageURL = nil }
        }
        return text
    }

    /// A web address written on its own can be pressed, except inside code.
    private static func linkAddresses(_ text: inout AttributedString) {
        let plain = String(text.characters)
        for match in plain.matches(of: /https?:\/\/[^\s<>\[\]]+/) {
            var address = String(plain[match.range])
            while let last = address.last, ".,;:!?)".contains(last) { address.removeLast() }
            let from = text.characters.index(
                text.startIndex, offsetBy: plain.distance(from: plain.startIndex, to: match.range.lowerBound))
            let to = text.characters.index(from, offsetBy: address.count)
            let taken = text[from..<to].runs.contains {
                $0.link != nil || $0.inlinePresentationIntent?.contains(.code) == true
            }
            if !taken, let url = URL(string: address) { text[from..<to].link = url }
        }
    }

    private static func cells(_ line: String) -> [String] {
        var row = Substring(line.trimmingCharacters(in: .whitespaces))
        if row.hasPrefix("|") { row = row.dropFirst() }
        if row.hasSuffix("|") && !row.hasSuffix("\\|") { row = row.dropLast() }
        var cells: [String] = []
        var cell = ""
        var code = false
        var escaped = false
        for character in row {
            if escaped {
                cell += character == "|" ? "|" : "\\" + String(character)
                escaped = false
            } else if character == "\\" {
                escaped = true
            } else if character == "|" && !code {
                cells.append(cell.trimmingCharacters(in: .whitespaces))
                cell = ""
            } else {
                if character == "`" { code.toggle() }
                cell.append(character)
            }
        }
        cells.append(cell.trimmingCharacters(in: .whitespaces))
        return cells
    }

    private static func isSeparator(_ line: String, columns: Int) -> Bool {
        let marks = cells(line)
        return line.contains("-") && line.contains("|") && marks.count == columns
            && marks.allSatisfy { $0.wholeMatch(of: /:?-+:?/) != nil }
    }
}
