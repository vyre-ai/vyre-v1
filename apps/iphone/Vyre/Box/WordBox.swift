import SwiftUI
import VyreKit

/// The box words are written in, everywhere: what stands before it, the field, the microphone, and send.
struct WordBox<Lead: View>: View {
    let prompt: String
    @Binding var words: String
    @Binding var picked: [Picked]
    var sending = false
    /// Set while an answer is being written: Stop stands where Send does.
    var stop: (() -> Void)?
    var typing: FocusState<Bool>.Binding
    let send: () -> Void
    @ViewBuilder var lead: Lead
    @State private var ear = Dictation()

    var body: some View {
        let empty = words.trimmed.isEmpty && picked.isEmpty
        VStack(spacing: 6) {
            if let trouble = ear.trouble {
                Text(trouble).font(.footnote).foregroundStyle(Theme.amber).multilineTextAlignment(.center)
            }
            HStack(alignment: .bottom, spacing: 8) {
                lead
                VStack(alignment: .leading, spacing: 0) {
                    if !picked.isEmpty { PickedRow(picked: $picked) }
                    HStack(alignment: .bottom, spacing: 0) {
                        TextField(prompt, text: $words, axis: .vertical)
                            .lineLimit(1...6)
                            .focused(typing)
                            .padding(.vertical, 11).padding(.leading, 16)
                        if ear.listening {
                            Button { ear.stop() } label: {
                                Image(systemName: "waveform").font(.body)
                                    .symbolEffect(.variableColor.iterative)
                                    .foregroundStyle(Theme.amber)
                                    .frame(width: 44, height: 44).contentShape(Rectangle())
                            }
                            .accessibilityLabel("Stop listening")
                        } else if empty {
                            Button { ear.start(after: words) { words = $0 } } label: {
                                Image(systemName: "mic").font(.body).foregroundStyle(Theme.ink3)
                                    .frame(width: 44, height: 44).contentShape(Rectangle())
                            }
                            .accessibilityLabel("Speak")
                        }
                        if empty, let stop {
                            RoundAct(symbol: "stop.fill", name: "Stop", press: stop)
                        } else if !empty {
                            RoundAct(symbol: "arrow.up", name: "Send") {
                                ear.stop()
                                send()
                            }
                            .disabled(sending)
                        }
                    }
                }
                .frame(minHeight: 44)
                .glass(RoundedRectangle(cornerRadius: 22))
            }
        }
        .foregroundStyle(Theme.ink)
        .onDisappear { ear.stop() }
    }
}

/// The round black button at the end of the box.
struct RoundAct: View {
    let symbol: String
    let name: String
    let press: () -> Void

    var body: some View {
        Button(action: press) {
            Image(systemName: symbol).font(.system(size: symbol == "arrow.up" ? 17 : 13, weight: .semibold))
                .foregroundStyle(Theme.actInk)
                .frame(width: 34, height: 34)
                .background(Theme.act, in: Circle())
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(Shrink())
        .accessibilityLabel(name)
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
