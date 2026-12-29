import SwiftUI

/// What an agent or a person wrote, laid out: headings, lists, tables, code and links.
struct MarkdownText: View {
    let text: String

    var body: some View {
        let blocks = Markdown.blocks(text)
        VStack(alignment: .leading, spacing: 10) {
            ForEach(blocks.indices, id: \.self) { BlockView(block: blocks[$0]) }
        }
        .font(.body)
        .foregroundStyle(Theme.ink)
        .tint(Theme.ink)
    }
}

private struct BlockView: View {
    let block: Block

    var body: some View {
        switch block {
        case .paragraph(let text): Line(text)
        case .heading(let level, let text):
            Line(text).font(level == 1 ? .title2 : level == 2 ? .title3 : .headline).fontWeight(.semibold)
                .accessibilityAddTraits(.isHeader)
        case .list(let start, let items):
            VStack(alignment: .leading, spacing: 5) {
                ForEach(items.indices, id: \.self) { index in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        if let done = items[index].done {
                            Image(systemName: done ? "checkmark.square" : "square")
                                .accessibilityLabel(done ? "Done" : "Not done")
                        } else if let start {
                            Text(verbatim: "\(start + index).").monospacedDigit()
                        } else {
                            Text(verbatim: "\u{2022}")
                        }
                        Line(items[index].text)
                    }
                }
            }
        case .quote(let text):
            Line(text).foregroundStyle(Theme.ink2).padding(.leading, 12)
                .overlay(alignment: .leading) { Rectangle().fill(Theme.ink3.opacity(0.3)).frame(width: 2) }
        case .code(let language, let text): CodeBox(language: language, text: text)
        case .table(let head, let rows): TableBox(head: head, rows: rows)
        case .rule: Divider()
        }
    }
}

private struct Line: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(Markdown.inline(text)).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
    }
}

private struct CodeBox: View {
    let language: String
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(verbatim: language).font(.footnote).foregroundStyle(Theme.ink3)
                Spacer()
                Button("Copy") { UIPasteboard.general.string = text }
                    .font(.footnote).foregroundStyle(Theme.ink2).frame(minHeight: 32)
            }
            .padding(.horizontal, 12)
            ScrollView(.horizontal) {
                Text(verbatim: text).font(.system(.footnote, design: .monospaced))
                    .padding(.horizontal, 12).padding(.bottom, 12)
            }
        }
        .background(Theme.soft, in: RoundedRectangle(cornerRadius: 12))
    }
}

/// A wide table slides sideways inside the message, so it never widens the screen.
private struct TableBox: View {
    let head: [String]
    let rows: [[String]]

    var body: some View {
        ScrollView(.horizontal) {
            Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 7) {
                GridRow {
                    ForEach(head.indices, id: \.self) { cell(head[$0]).fontWeight(.semibold) }
                }
                ForEach(rows.indices, id: \.self) { row in
                    Divider()
                    GridRow {
                        ForEach(rows[row].indices, id: \.self) { cell(rows[row][$0]) }
                    }
                }
            }
            .font(.subheadline)
        }
    }

    private func cell(_ text: String) -> some View {
        Text(Markdown.inline(text)).lineLimit(3).frame(maxWidth: 220, alignment: .leading)
    }
}
