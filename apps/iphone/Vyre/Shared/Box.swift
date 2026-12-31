import SwiftUI

/// Rows held together in one box: raised on a page, soft on a sheet.
struct RowBox<Content: View>: View {
    var raised = true
    @ViewBuilder var content: Content

    var body: some View {
        VStack(spacing: 0) { content }
            .clipShape(RoundedRectangle(cornerRadius: 24))
            .background {
                RoundedRectangle(cornerRadius: 24).fill(raised ? Theme.card : Theme.soft)
                    .shadow(color: .black.opacity(raised ? 0.07 : 0), radius: 14, y: 6)
            }
            .padding(.horizontal, 16)
    }
}

/// A row of such a box: a sign, a name, and what it is set to.
struct BoxRow<End: View>: View {
    let symbol: String
    let name: String
    var under = ""
    var value = ""
    @ViewBuilder var end: End
    @Environment(\.dynamicTypeSize) private var letters

    var body: some View {
        HStack(spacing: 16) {
            Image(systemName: symbol).font(.system(size: 18)).foregroundStyle(Theme.ink2).frame(width: 24).accessibilityHidden(true)
            // large letters get the value on a line of its own
            let lines = letters.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 10))
            lines {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: name).font(.body.weight(.medium)).foregroundStyle(Theme.ink)
                    if !under.isEmpty { Text(verbatim: under).font(.subheadline).foregroundStyle(Theme.ink3) }
                }
                .lineLimit(2).layoutPriority(1)
                if !letters.isAccessibilitySize { Spacer(minLength: 0) }
                if !value.isEmpty { Text(verbatim: value).font(.subheadline).foregroundStyle(Theme.ink3).lineLimit(1) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            end
        }
        .padding(.horizontal, 18).padding(.vertical, 8)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

extension BoxRow where End == Arrow {
    init(symbol: String, name: String, under: String = "", value: String = "") {
        self.init(symbol: symbol, name: name, under: under, value: value) { Arrow() }
    }
}

struct BoxHair: View {
    var body: some View { Divider().padding(.leading, 58) }
}
