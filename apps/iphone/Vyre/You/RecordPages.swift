import SwiftUI
import VyreKit

/// The kinds of records this company keeps, the ones with something in them first.
struct RecordsPage: View {
    @Environment(Here.self) private var here
    @State private var types = Answer("schema.types.list", ["section": "space", "limit": 200])

    var body: some View {
        let all = types.json["types"].list.filter { !$0["system"].isTrue }
            .sorted { ($0["rowCount"].count > 0 ? 0 : 1, $0["plural"].text) < ($1["rowCount"].count > 0 ? 0 : 1, $1["plural"].text) }
        PlainPage(title: "Records") {
            if all.isEmpty { Calm(answer: types, empty: "No records yet.") }
            ForEach(all, id: \.["key"].text) { type in
                if type != all.first { Hair() }
                Button { here.go(.page(.type(type["key"].text, type["plural"].text))) } label: {
                    Line(title: type["plural"].text, time: type["rowCount"].count > 0 ? "\(type["rowCount"].count)" : "") { Square(symbol: "tablecells") } end: { Arrow() }
                }
                .buttonStyle(RowPress()).opacity(type["rowCount"].count > 0 ? 1 : 0.5)
            }
        }
        .follows(here.session, types)
    }
}

/// The rows of one kind. A press opens one with everything the server shows of it.
struct RecordRows: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let type: String
    let name: String
    @State private var about: Answer
    @State private var rows: Answer
    @State private var open: String?

    init(type: String, name: String) {
        (self.type, self.name) = (type, name)
        _about = State(initialValue: Answer("schema.types.get", ["type": .string(type)]))
        _rows = State(initialValue: Answer("records.query", ["type": .string(type), "limit": 100]))
    }

    var body: some View {
        let all = rows.json["rows"].list
        let fields = about.json["type"]["fields"].list
        let title = about.json["type"]["titleField"].text
        PlainPage(title: name) {
            if all.isEmpty || !about.known { Calm(answer: about.known ? rows : about, empty: "Nothing in here yet.") }
            if about.known {
                ForEach(all, id: \.["id"].text) { row in
                    let id = row["id"].text
                    if row != all.first { Divider().padding(.leading, 22) }
                    VStack(alignment: .leading, spacing: 0) {
                        Button { withAnimation(.snappy) { open = open == id ? nil : id } } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(verbatim: words(row["fields"][title]).nonEmpty ?? "No name").font(.body.weight(.semibold))
                                    if open != id, let more = line(row, fields, title).nonEmpty {
                                        Text(verbatim: more).font(.subheadline).foregroundStyle(Theme.ink3).lineLimit(1)
                                    }
                                }
                                Spacer(minLength: 8)
                                Image(systemName: "chevron.down").font(.footnote.weight(.medium)).foregroundStyle(Theme.ink3)
                                    .rotationEffect(.degrees(open == id ? 180 : 0)).accessibilityHidden(true)
                            }
                            .padding(.horizontal, 22).padding(.vertical, 11)
                        }
                        .buttonStyle(RowPress())
                        if open == id {
                            ForEach(fields.filter { $0["key"].text != title }, id: \.["key"].text) { field in
                                if let value = words(row["fields"][field["key"].text]).nonEmpty {
                                    HStack(alignment: .firstTextBaseline, spacing: 16) {
                                        Text(verbatim: field["title"].text).foregroundStyle(Theme.ink3)
                                        Spacer(minLength: 0)
                                        Text(verbatim: value).multilineTextAlignment(.trailing).textSelection(.enabled)
                                    }
                                    .font(.subheadline).padding(.horizontal, 22).padding(.vertical, 7)
                                }
                            }
                        }
                    }
                    .foregroundStyle(Theme.ink)
                }
                if let total = rows.json["total"].number, Int(total) > all.count {
                    Text("The first \(all.count) of \(Int(total)).").font(.footnote).foregroundStyle(Theme.ink3).padding(22)
                }
            }
        }
        .follows(here.session, about, rows)
    }

    private func line(_ row: JSON, _ fields: [JSON], _ title: String) -> String {
        fields.filter { $0["key"].text != title }.map { words(row["fields"][$0["key"].text]) }.filter { !$0.isEmpty }.prefix(2).joined(separator: ", ")
    }

    /// A value as words. Ids of people and agents become names; anything built of parts is left out.
    private func words(_ value: JSON) -> String {
        if let known = model.names[value.text] { return known }
        if !value.text.isEmpty { return value.text }
        if let number = value.number { return number.formatted() }
        if case .bool(let yes) = value { return yes ? "Yes" : "No" }
        return value.list.map(words).filter { !$0.isEmpty }.joined(separator: ", ")
    }
}
