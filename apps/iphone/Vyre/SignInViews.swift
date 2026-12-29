import SwiftUI
import VyreKit

/// One field as the design draws it: a small label inside a card, the words under it.
private struct Labelled<Field: View>: View {
    let label: String
    @ViewBuilder let field: Field

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(label).font(.footnote).foregroundStyle(Theme.ink3).accessibilityHidden(true)
            field.font(.body).frame(minHeight: 26).accessibilityLabel(label)
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 14))
        .shadow(color: .black.opacity(0.05), radius: 10, y: 6)
    }
}

/// The dark button, and the quiet one.
struct WideButton: ButtonStyle {
    var quiet = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 50)
            .foregroundStyle(quiet ? Theme.ink : Theme.actInk)
            .background(quiet ? Theme.soft : Theme.act, in: Capsule())
            .opacity(configuration.isPressed || !enabled ? 0.6 : 1)
    }
}

private struct SignPage<Content: View>: View {
    let title: String
    let line: String
    let problem: String?
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(title).font(.largeTitle.bold()).accessibilityAddTraits(.isHeader).accessibilityIdentifier("sign.title")
                Text(line).font(.subheadline).foregroundStyle(Theme.ink3).padding(.bottom, 14)
                content
                if let problem {
                    Label(problem, systemImage: "exclamationmark.circle")
                        .font(.subheadline).foregroundStyle(Theme.amber)
                }
            }
            .padding(.horizontal, 16).padding(.top, 60)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.floor)
        .foregroundStyle(Theme.ink)
    }
}

struct SignInView: View {
    @Environment(AppModel.self) private var model
    @State private var address = ""
    @State private var username = ""
    @State private var password = ""

    var body: some View {
        SignPage(title: "Sign in", line: "Use the address of your company's Vyre.", problem: model.problem) {
            Labelled(label: "Address") {
                TextField("", text: $address)
                    .textContentType(.URL).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            Labelled(label: "Username") {
                TextField("", text: $username)
                    .textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            Labelled(label: "Password") {
                SecureField("", text: $password).textContentType(.password).onSubmit(go)
            }
            Button(model.busy ? "Signing in" : "Sign in", action: go)
                .buttonStyle(WideButton())
                .disabled(model.busy || address.isEmpty || username.isEmpty || password.isEmpty)
                .padding(.top, 12)
        }
        .onAppear { if address.isEmpty { address = model.lastAddress } }
    }

    private func go() {
        guard !model.busy, !address.isEmpty, !username.isEmpty, !password.isEmpty else { return }
        Task { await model.signIn(address: address, username: username, password: password) }
    }
}

struct CodeView: View {
    @Environment(AppModel.self) private var model
    let challenge: Accounts.Challenge
    @State private var code = ""

    var body: some View {
        SignPage(title: "Enter your code", line: "Open your authenticator app and type the 6 numbers.", problem: model.problem) {
            // a recovery code has letters, so the whole keyboard stays reachable
            Labelled(label: "Code") {
                TextField("", text: $code)
                    .textContentType(.oneTimeCode).keyboardType(.numbersAndPunctuation)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            Button("Continue") { Task { await model.confirm(challenge, code: code) } }
                .buttonStyle(WideButton())
                .disabled(model.busy || code.isEmpty)
                .padding(.top, 12)
            Button("Back") { model.backToSignIn() }.buttonStyle(WideButton(quiet: true))
        }
    }
}
