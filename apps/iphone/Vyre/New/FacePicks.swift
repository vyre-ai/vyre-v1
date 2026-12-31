import SwiftUI
import VyreKit

/// Who to ask, one beside the other. The last one is a new agent.
struct FacePicks: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @Binding var agentId: String
    @Binding var making: Bool

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView(.horizontal) {
                HStack(spacing: 4) {
                    ForEach(here.mates, id: \.["agentId"].text) { agent in
                        let id = agent["agentId"].text
                        pick(on: !making && id == agentId, name: agent["name"].text) {
                            AgentFace(id: id, size: 56, state: id == agentId && !making ? .listening : .idle)
                        } press: {
                            (making, agentId) = (false, id)
                        }
                        .id(id)
                    }
                    pick(on: making, name: "New agent") {
                        Image(systemName: "plus").font(.title2).foregroundStyle(Theme.ink2)
                            .frame(width: 56, height: 56)
                            .background(making ? .clear : Theme.soft, in: Circle())
                    } press: {
                        making = true
                    }
                    .id("new")
                }
                .padding(.horizontal, 14)
            }
            .scrollIndicators(.hidden)
            .onAppear { scroll.scrollTo(making ? "new" : agentId, anchor: .center) }
            .onChange(of: agentId) { _, id in withAnimation(.snappy) { scroll.scrollTo(id, anchor: .center) } }
            .onChange(of: making) { _, on in if on { withAnimation(.snappy) { scroll.scrollTo("new", anchor: .trailing) } } }
        }
        .sensoryFeedback(.selection, trigger: agentId)
        .sensoryFeedback(.selection, trigger: making)
    }

    private func pick(on: Bool, name: String, @ViewBuilder face: () -> some View, press: @escaping () -> Void) -> some View {
        Button { withAnimation(.snappy(duration: 0.2), press) } label: {
            VStack(spacing: 6) {
                face()
                Text(verbatim: name).font(.footnote.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
            }
            .opacity(on ? 1 : 0.5)
            .frame(width: 86).padding(.top, 12).padding(.bottom, 9)
            .background(on ? Theme.soft : .clear, in: RoundedRectangle(cornerRadius: 24))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .accessibilityLabel(name)
        .accessibilityAddTraits(on ? [.isSelected, .isButton] : .isButton)
    }
}

/// Old chats with this agent, newest first.
struct GoOnWith: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let agentId: String

    var body: some View {
        let rows = model.rows.filter { $0.agents.contains(agentId) && $0.kind == "chat" }.prefix(6)
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                Text("Or go on with").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink3)
                    .padding(.horizontal, 22).padding(.top, 8).padding(.bottom, 2).accessibilityAddTraits(.isHeader)
                Rows(items: Array(rows), from: 22) { row in
                    Button { here.goUnder(.chat(row.threadId)) } label: {
                        HStack(spacing: 14) {
                            Text(verbatim: model.title(row) ?? " ").foregroundStyle(Theme.ink).lineLimit(1)
                            Spacer(minLength: 8)
                            Text(When.short(When.date(row.lastAt))).font(.footnote).foregroundStyle(Theme.ink3)
                            Arrow()
                        }
                        .padding(.horizontal, 22).frame(minHeight: 48)
                    }
                    .buttonStyle(RowPress())
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// A few beginnings for somebody who does not know what to write.
struct WhatShouldItDo: View {
    let fill: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("What should it do?").font(.title2.bold()).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader)
            Text("Say it in a sentence. It picks a name and a face, and you can change both.")
                .font(.subheadline).foregroundStyle(Theme.ink3).padding(.top, 4).padding(.bottom, 10)
            ForEach(["Answers new leads", "Keeps the books", "Tests the site every night"], id: \.self) { words in
                Button(words) { fill(words) }
                    .buttonStyle(Quiet(wide: true, alignment: .leading))
            }
        }
        .padding(.horizontal, 22)
    }
}
