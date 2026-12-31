import SwiftUI

/// A page one step in: its big name and what is on it, with the system's own bar and way back.
struct PlainPage<Content: View>: View {
    let title: String
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text(verbatim: title).font(.largeTitle.weight(.heavy)).foregroundStyle(Theme.ink)
                    .lineLimit(2).minimumScaleFactor(0.6)
                    .padding(.horizontal, 22).padding(.bottom, 6)
                    .accessibilityAddTraits(.isHeader)
                content
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.bottom, 30)
        }
        .background(Theme.floor.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
    }
}
