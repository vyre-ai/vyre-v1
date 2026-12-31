import SwiftUI
import VyreKit

/// What the team wrote for everyone, newest first, and a box to write more.
struct ForumPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var posts = Answer("forum.feed", ["limit": 30])

    var body: some View {
        let all = posts.json["posts"].list
        PlainPage(title: "Forum") {
            if all.isEmpty { Calm(answer: posts, empty: "Nothing said yet. What you write here everyone can read.") }
            LazyVStack(spacing: 0) {
                ForEach(all, id: \.["postId"].text) { post in
                    if post != all.first { Divider().padding(.leading, 22) }
                    Button { here.go(.page(.post(post["postId"].text))) } label: {
                        PostWords(post: post, short: true).padding(.vertical, 14)
                    }
                    .buttonStyle(RowPress())
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            PostBox(prompt: "Write to everyone", key: "forum") { words in
                ["body": .string(words), "place": "everyone", "idempotencyKey": .string("phone:" + UUID().uuidString)]
            }
        }
        .follows(here.session, posts)
        .onChange(of: all.first?["createdAt"].number, initial: true) { _, newest in
            if let newest { Seen.forum(here.account, max(newest, Seen.forum(here.account))) }
        }
    }
}

/// One post with its answers.
struct PostPage: View {
    @Environment(Here.self) private var here
    let id: String
    @State private var answer: Answer

    init(id: String) {
        self.id = id
        _answer = State(initialValue: Answer("forum.get", ["postId": .string(id)]))
    }

    var body: some View {
        let post = answer.json["post"]
        let replies = answer.json["replies"].list
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if answer.known {
                    PostWords(post: post, short: false).padding(.vertical, 14)
                    ForEach(replies, id: \.["postId"].text) { reply in
                        Divider().padding(.leading, 22)
                        PostWords(post: reply, short: false).padding(.vertical, 14)
                    }
                } else {
                    Calm(answer: answer, empty: "")
                }
            }
        }
        .background(Theme.floor.ignoresSafeArea())
        .navigationTitle("Forum").navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            PostBox(prompt: "Answer", key: "forum:" + id, capability: "forum.reply") { words in
                ["postId": .string(id), "body": .string(words), "idempotencyKey": .string("phone:" + UUID().uuidString)]
            }
        }
        .follows(here.session, answer)
    }
}

/// Who wrote it, when, the words, and a thank you.
private struct PostWords: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let post: JSON
    let short: Bool

    var body: some View {
        let by = Party(kind: post["by"]["kind"].text, id: post["by"]["id"].text)
        let thanks = post["reactions"].list.first { $0["reaction"].text == "thanks" }
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Button { here.show(by.kind == "agent" ? .agent(by.id) : .person(by.id)) } label: {
                    if by.kind == "agent" { AgentFace(id: by.id, size: 30) } else { PersonMark(id: by.id, name: model.name(by), size: 30) }
                }
                .buttonStyle(Shrink()).accessibilityLabel(model.name(by))
                Text(verbatim: model.name(by)).font(.subheadline.weight(.semibold))
                Spacer(minLength: 4)
                Text(When.short(When.date(post["createdAt"].number ?? 0))).font(.footnote).foregroundStyle(Theme.ink3)
            }
            if short {
                Text(verbatim: post["body"].text).lineLimit(5).multilineTextAlignment(.leading)
            } else {
                MarkdownText(text: post["more"].text.isEmpty ? post["body"].text : post["body"].text + "\n\n" + post["more"].text)
            }
            ForEach(post["files"].list, id: \.["fileId"].text) { file in
                Button { here.show(.file(FileRef(id: file["fileId"].text, name: file["name"].text))) } label: {
                    Label { Text(verbatim: file["name"].text) } icon: { Image(systemName: FileKind.symbol(name: file["name"].text, kind: "")) }
                }
                .buttonStyle(Quiet()).font(.subheadline)
            }
            HStack(spacing: 18) {
                Button { thank(!(thanks?["mine"].isTrue ?? false)) } label: {
                    Label(thanks.map { "\($0["count"].count)" } ?? "", systemImage: thanks?["mine"].isTrue == true ? "heart.fill" : "heart")
                }
                .buttonStyle(Quiet())
                .accessibilityLabel("Thanks, \(thanks?["count"].count ?? 0)")
                .accessibilityAddTraits(thanks?["mine"].isTrue == true ? .isSelected : [])
                if short, post["replies"].count > 0 {
                    Text(post["replies"].count == 1 ? "1 answer" : "\(post["replies"].count) answers")
                }
            }
            .font(.footnote).foregroundStyle(Theme.ink3)
        }
        .foregroundStyle(Theme.ink)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 22)
    }

    private func thank(_ on: Bool) {
        Task {
            do {
                try await here.session.ask("forum.react", ["postId": post["postId"], "reaction": "thanks", "on": .bool(on)])
            } catch { model.said = AppModel.words(error) }
            await here.session.lookAgain("forum.feed", "forum.get")
        }
    }
}

/// The box under the Forum. Words that were not taken stay in it.
private struct PostBox: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let prompt: String
    let key: String
    var capability = "forum.post"
    let input: (String) -> JSON
    @State private var sending = false
    @State private var none: [Picked] = []
    @FocusState private var typing: Bool

    var body: some View {
        let words = Binding(get: { model.drafts[key] ?? "" }, set: { model.drafts[key] = $0 })
        WordBox(prompt: prompt, words: words, picked: $none, sending: sending, typing: $typing, send: {
            sending = true
            Task {
                defer { sending = false }
                do {
                    try await here.session.ask(capability, input(words.wrappedValue.trimmed))
                    (words.wrappedValue, typing) = ("", false)
                    await here.session.lookAgain("forum.feed", "forum.get")
                } catch { model.said = AppModel.words(error) }
            }
        }) {}
            .padding(.horizontal, 12).padding(.vertical, 8)
    }
}
