import SwiftUI
import UIKit
import VyreKit

struct AddressPage: View {
    @Bindable var way: WayIn
    @FocusState private var typing: Bool

    var body: some View {
        TypingPage(problem: way.problem) {
            Text("Where is your team?").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 8)
            Labelled(label: "Address") {
                TextField("", text: $way.address)
                    .textContentType(.URL).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .submitLabel(.continue).focused($typing).onSubmit(go)
            }
            Text("It is in the address bar when you use Vyre on your computer.").font(.footnote).foregroundStyle(Theme.ink3)
                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
            ProblemLine(words: way.problem)
            Button(way.busy ? "Looking" : "Continue", action: go).buttonStyle(WideButton())
                .disabled(way.busy || way.address.trimmed.isEmpty).padding(.top, 8).id("go")
            if way.mayAllowCamera, let settings = URL(string: UIApplication.openSettingsURLString) {
                Link("Allow the camera", destination: settings).buttonStyle(PlainWide())
            }
        }
        .onAppear { typing = true }
        .onChange(of: way.address) { way.problem = nil }
    }

    private func go() { Task { await way.lookUp() } }
}

struct CompanyPage: View {
    private enum Field { case username, password, readable }

    let way: WayIn
    let team: Team
    @State private var username = ""
    @State private var password = ""
    @State private var shown = false
    @FocusState private var typing: Field?

    var body: some View {
        TypingPage(problem: way.problem) {
            TeamMark(team: team, size: 84)
            Text(verbatim: team.name).font(.title2.bold()).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader).padding(.top, 4)
            Text(verbatim: team.address.shown).font(.footnote).foregroundStyle(Theme.ink3).padding(.bottom, 10)
            if team.password { fields } else { otherWay }
        }
    }

    @ViewBuilder private var fields: some View {
        Labelled(label: "Username") {
            TextField("", text: $username)
                .textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled()
                .submitLabel(.next).focused($typing, equals: .username).onSubmit { typing = .password }
        }
        HStack(spacing: 0) {
            Labelled(label: "Password") {
                Group {
                    if shown {
                        TextField("", text: $password).autocorrectionDisabled().textInputAutocapitalization(.never).focused($typing, equals: .readable)
                            .onAppear { typing = .readable }
                    } else {
                        SecureField("", text: $password).focused($typing, equals: .password)
                            .onAppear { if typing != nil || !password.isEmpty { typing = .password } }
                    }
                }
                .textContentType(.password).submitLabel(.go).onSubmit(go)
                .padding(.trailing, 56)
            }
        }
        .overlay(alignment: .trailing) {
            Button(shown ? "Hide" : "Show") {
                shown.toggle()
            }
            .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink2)
            .frame(minWidth: 60, minHeight: 44).contentShape(Rectangle()).padding(.trailing, 6)
            .accessibilityLabel(shown ? "Hide the password" : "Show the password")
        }
        ProblemLine(words: way.problem)
        Button(way.busy ? "Signing in" : "Sign in", action: go).buttonStyle(WideButton())
            .disabled(way.busy || username.trimmed.isEmpty || password.isEmpty).padding(.top, 8).id("go")
            .onAppear { typing = .username }
    }

    @ViewBuilder private var otherWay: some View {
        Text("Your team does not use passwords. On your computer, open Vyre and choose Add your iPhone.")
            .foregroundStyle(Theme.ink2).multilineTextAlignment(.center)
        Button("Scan the code") { way.scan() }.buttonStyle(WideButton()).padding(.top, 8)
    }

    private func go() {
        guard !username.trimmed.isEmpty, !password.isEmpty else { return }
        Task { await way.signIn(team, username: username.trimmed, password: password) }
    }
}

/// The second step, for who has one.
struct SecondStep: View {
    let way: WayIn
    let challenge: Accounts.Challenge
    @State private var code = ""

    // the keyboard waits for a tap: iOS asks here whether to save the password, and the two would lie over each other
    var body: some View {
        TypingPage(problem: way.problem) {
            Text("Type the 6 numbers").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader).frame(maxWidth: .infinity, alignment: .leading)
            Text("They are in your authenticator app. A recovery code works too.").foregroundStyle(Theme.ink2)
                .frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 8)
            // a recovery code has letters, so the whole keyboard stays reachable
            Labelled(label: "Code") {
                TextField("", text: $code)
                    .textContentType(.oneTimeCode).keyboardType(.numbersAndPunctuation)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .submitLabel(.go).onSubmit(go)
            }
            ProblemLine(words: way.problem)
            Button(way.busy ? "Signing in" : "Continue", action: go).buttonStyle(WideButton())
                .disabled(way.busy || code.trimmed.isEmpty).padding(.top, 8).id("go")
        }
    }

    private func go() { Task { await way.confirm(challenge, code: code) } }
}
