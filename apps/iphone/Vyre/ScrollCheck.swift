#if DEBUG
    import SwiftUI

    /// A long chat without a server, for the test that scrolls it with a finger (-scroll-check).
    struct ScrollCheck: View {
        @State private var replied = 0
        @State private var words = "Writing"
        @State private var count = 200
        @State private var text = ""
        @State private var sent: String?
        @State private var writing = false

        var body: some View {
            ScrollView {
                LazyVStack(spacing: 20) {
                    ForEach(1...count, id: \.self) { number in
                        VStack(alignment: .leading, spacing: 5) {
                            Text("Message \(number)").font(.footnote)
                            MarkdownText(text: "Here is **what I found** in [the notes](https://example.com).\n\n- The first point is a long one, so that it takes more than one line on the phone.\n- The second.\n\nAnd a closing line.")
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                        .onTapGesture(count: 2) {}
                        .contextMenu { Button("Copy") {} }
                        .modifier(SlideToReply { replied += 1 })
                        .id(number)
                    }
                    if CommandLine.arguments.contains("-writing") { MarkdownText(text: words) }
                }
                .padding(.horizontal, 18).padding(.vertical, 12)
            }
            .scrollDismissesKeyboard(.interactively)
            .modifier(FollowTheEnd(sent: sent))
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack {
                    Text("Replied \(replied)")
                    // the test starts the answer once it has scrolled up: growing from launch, it pushed the last message
                    // off the screen before a slow machine had looked
                    if CommandLine.arguments.contains("-writing") { Button("Write") { writing = true } }
                    HStack {
                        TextField("Box", text: $text)
                        Button("Send") {
                            count += 1
                            text = ""
                            sent = "\(count)"
                        }
                    }
                    .padding(12)
                }
                .background(.regularMaterial)
            }
            .task(id: writing) {
                while writing && !Task.isCancelled {
                    try? await Task.sleep(for: .milliseconds(120))
                    words += " some more words"
                }
            }
        }
    }
#endif
