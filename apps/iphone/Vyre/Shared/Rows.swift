import SwiftUI
import VyreKit

/// The words over a group of rows, with room for something at the right.
struct Heading<End: View>: View {
    let words: String
    @ViewBuilder var end: End

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(words).font(.title3.bold()).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            end
        }
        .padding(.horizontal, 22).padding(.top, 20).padding(.bottom, 4)
    }
}

extension Heading where End == EmptyView {
    init(_ words: String) { self.init(words: words) { EmptyView() } }
}

/// One line of a list: what it is, two lines of words, and what stands at the end.
struct Line<Lead: View, End: View>: View {
    let title: String
    var note = ""
    var time = ""
    var amber = false
    @ViewBuilder var lead: Lead
    @ViewBuilder var end: End

    var body: some View {
        HStack(spacing: 14) {
            lead.frame(minWidth: 42)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(verbatim: title).font(.body.weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 0)
                    if !time.isEmpty { Text(time).font(.footnote).foregroundStyle(Theme.ink3).lineLimit(1).fixedSize() }
                }
                if !note.isEmpty {
                    Text(verbatim: note).font(.subheadline).foregroundStyle(amber ? Theme.amber : Theme.ink3)
                        .fontWeight(amber ? .medium : .regular).lineLimit(1)
                }
            }
            end
        }
        .foregroundStyle(Theme.ink)
        .padding(.horizontal, 20).padding(.vertical, 8)
        .frame(minHeight: 58)
        .accessibilityElement(children: .combine)
    }
}

extension Line where End == EmptyView {
    init(title: String, note: String = "", time: String = "", amber: Bool = false, @ViewBuilder lead: () -> Lead) {
        self.init(title: title, note: note, time: time, amber: amber, lead: lead) { EmptyView() }
    }
}

/// The arrow of a row that opens a page.
struct Arrow: View {
    var body: some View {
        Image(systemName: "chevron.right").font(.footnote.weight(.medium)).foregroundStyle(Theme.ink3).accessibilityHidden(true)
    }
}

/// The hair between two rows, from where the words begin.
struct Hair: View {
    var from: CGFloat = 76
    var body: some View { Divider().padding(.leading, from) }
}

/// Rows with a hair between them.
struct Rows<Item: Identifiable, Row: View>: View {
    let items: [Item]
    var from: CGFloat = 76
    @ViewBuilder let row: (Item) -> Row

    var body: some View {
        VStack(spacing: 0) {
            ForEach(items) { item in
                if item.id != items.first?.id { Hair(from: from) }
                row(item)
            }
        }
    }
}

/// A soft square with the sign of a file, a folder or a place.
struct Square: View {
    let symbol: String
    var size: CGFloat = 42

    var body: some View {
        Image(systemName: symbol).font(.system(size: size * 0.42))
            .foregroundStyle(Theme.ink2)
            .frame(width: size, height: size)
            .background(Theme.soft, in: RoundedRectangle(cornerRadius: size * 0.31))
            .accessibilityHidden(true)
    }
}

/// A person as a round letter in a colour of their own.
struct PersonMark: View {
    let id: String
    let name: String
    var size: CGFloat = 42
    var here = true

    var body: some View {
        Text(name.first.map { String($0).uppercased() } ?? "?")
            .font(.system(size: size * 0.42, weight: .semibold)).foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Self.colours[Self.place(id)], in: Circle())
            .opacity(here ? 1 : 0.55)
            .accessibilityHidden(true)
    }

    private static let colours: [Color] = [
        Color(red: 0.42, green: 0.55, blue: 0.84), Color(red: 0.81, green: 0.54, blue: 0.31), Color(red: 0.45, green: 0.64, blue: 0.47),
        Color(red: 0.69, green: 0.46, blue: 0.75), Color(red: 0.30, green: 0.62, blue: 0.66), Color(red: 0.80, green: 0.43, blue: 0.50),
    ]
    private static func place(_ id: String) -> Int { id.utf8.reduce(0) { ($0 &* 31 &+ Int($1)) & 0xFFFF } % colours.count }
}

/// The signed-in person's own picture: their first letters.
struct OwnMark: View {
    let name: String
    var size: CGFloat = 44

    var body: some View {
        Text(name.initials).font(.system(size: size * 0.34, weight: .semibold)).foregroundStyle(Theme.ink)
            .frame(width: size, height: size).background(Theme.soft, in: Circle())
    }
}

extension String {
    var initials: String { split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased() }
}
