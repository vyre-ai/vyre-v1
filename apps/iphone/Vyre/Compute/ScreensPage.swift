import SwiftUI
import VyreKit

/// The browsers agents have open on the server, as a picture that is asked for again every few seconds. The pictures are never kept.
struct ScreensPage: View {
    @Environment(Here.self) private var here
    @State private var browsers = Answer("computers.browser.profiles")

    var body: some View {
        let all = browsers.json["profiles"].list.filter { $0["running"].isTrue }
        PlainPage(title: "Its screens") {
            if all.isEmpty { Calm(answer: browsers, empty: "No browser is open now.") }
            ForEach(all, id: \.["agentId"].text) { one in Screen(browser: one) }
        }
        .follows(here.session, browsers, every: 10)
    }
}

private struct Screen: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let browser: JSON
    @State private var picture: UIImage?
    @State private var words = "Loading"

    var body: some View {
        let id = browser["agentId"].text
        let name = model.name(Party(kind: "agent", id: id))
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                FaceButton(id: id, size: 34)
                Text(verbatim: name).font(.body.weight(.semibold))
                Spacer()
                Text(browser["tabs"].count == 1 ? "1 page" : "\(browser["tabs"].count) pages").font(.footnote).foregroundStyle(Theme.ink3)
            }
            Group {
                if let picture {
                    Image(uiImage: picture).resizable().scaledToFit().accessibilityLabel("The browser of \(name)")
                } else {
                    Text(words).font(.subheadline).foregroundStyle(Theme.ink3).frame(maxWidth: .infinity, minHeight: 160)
                }
            }
            .background(Theme.soft).clipShape(RoundedRectangle(cornerRadius: 14))
        }
        .foregroundStyle(Theme.ink)
        .padding(16).card().padding(.horizontal, 16).padding(.vertical, 6)
        .task {
            while !Task.isCancelled {
                await look(id)
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    private func look(_ id: String) async {
        do {
            let seen = try await here.session.ask("computers.browser.preview", ["agentId": .string(id)])
            picture = Data(base64Encoded: seen["png"].text).flatMap(UIImage.init(data:))
            words = seen["state"].text == "asleep" ? "Asleep" : seen["state"].text == "held" ? "Somebody has taken it over" : "No picture now"
        } catch {
            if picture == nil { words = AppModel.words(error) }
        }
    }
}
