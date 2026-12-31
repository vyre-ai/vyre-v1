import SwiftUI
import VyreKit

/// A face that opens its agent's card. Every face in the app that is not part of a larger press is one of these.
struct FaceButton: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    let size: CGFloat
    var state: FaceState = .idle

    var body: some View {
        Button { here.show(.agent(id)) } label: {
            AgentFace(id: id, size: size, state: state)
                .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(Shrink())
        .frame(width: size, height: max(size, 44))
        .accessibilityLabel(model.name(Party(kind: "agent", id: id)))
        .accessibilityHint("Opens the card")
    }
}

/// An agent in a grid: the face, the name and a word on what it does.
struct Mate: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    let size: CGFloat
    var state: FaceState = .idle
    let words: String

    var body: some View {
        Button { here.show(.agent(id)) } label: {
            VStack(spacing: 2) {
                AgentFace(id: id, size: size, state: state).padding(.bottom, 6)
                Text(verbatim: model.name(Party(kind: "agent", id: id))).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink)
                Text(verbatim: words).font(.footnote).foregroundStyle(Theme.ink3)
            }
            .lineLimit(1)
            .frame(maxWidth: .infinity).padding(.vertical, 6).contentShape(Rectangle())
        }
        .buttonStyle(Shrink())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the card")
    }
}
