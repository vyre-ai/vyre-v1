import SwiftUI

/// Home, Chats, Team and Files on one strip. A finger moves it, or a press on the bar below.
struct FourPages: View {
    @Environment(Here.self) private var here
    /// Where the strip stands, in pages, so the bar's mark moves with the finger.
    @State private var at: CGFloat = 0

    var body: some View {
        @Bindable var here = here
        ScrollView(.horizontal) {
            HStack(spacing: 0) {
                ForEach(Tab.allCases) { tab in
                    page(tab)
                        .containerRelativeFrame(.horizontal)
                        // a page that is not seen is not read out either
                        .accessibilityHidden(here.tab != tab)
                        .id(tab)
                }
            }
            .scrollTargetLayout()
        }
        .scrollIndicators(.hidden)
        .scrollTargetBehavior(.paging)
        .scrollPosition(id: Binding(get: { here.tab }, set: { if let next = $0 { here.tab = next } }))
        .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.x / max(1, $0.containerSize.width) } action: { at = $1 }
        .ignoresSafeArea(.container, edges: .bottom)
        .background(Theme.floor.ignoresSafeArea())
        .overlay(alignment: .bottom) { LineNote().padding(.bottom, 78) }
        .overlay(alignment: .bottom) { MainBar(at: at) }
        .overlay(alignment: .topTrailing) { TopButtons() }
        .sensoryFeedback(.selection, trigger: here.tab)
        .ignoresSafeArea(.keyboard)
    }

    @ViewBuilder private func page(_ tab: Tab) -> some View {
        switch tab {
        case .home: HomePage()
        case .chats: ChatsPage()
        case .team: TeamPage()
        case .files: FilesPage()
        }
    }
}

/// One of the four: its big name, then what is on it. It scrolls by itself.
struct MainPage<Head: View, Content: View>: View {
    @ViewBuilder var head: Head
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                head
                    .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
                    .padding(.leading, 22).padding(.trailing, 124)
                content
            }
            .padding(.bottom, 130)
        }
        .scrollIndicators(.hidden)
        .overlay(alignment: .top) {
            // only the strip of the clock fades what slides under it
            LinearGradient(colors: [Theme.floor, Theme.floor.opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(height: 16).offset(y: -4).allowsHitTesting(false)
                .background(alignment: .bottom) { Theme.floor.frame(height: 200).offset(y: -16).allowsHitTesting(false) }
        }
    }
}

extension MainPage where Head == PageName {
    init(title: String, @ViewBuilder content: () -> Content) { self.init(head: { PageName(words: title) }, content: content) }
}

struct PageName: View {
    let words: String

    var body: some View {
        Text(verbatim: words).font(.largeTitle.weight(.heavy)).foregroundStyle(Theme.ink)
            .lineLimit(1).minimumScaleFactor(0.6)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Search, and the person's own picture.
private struct TopButtons: View {
    @Environment(Here.self) private var here

    var body: some View {
        HStack(spacing: 8) {
            RoundButton(name: "Search", symbol: "magnifyingglass") { here.cover = .search }
            Button { here.go(.you) } label: { OwnMark(name: here.account.name) }
                .buttonStyle(Shrink())
                .accessibilityLabel("You")
        }
        .padding(.trailing, 16).padding(.top, 4)
    }
}
