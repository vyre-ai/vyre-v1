import SwiftUI
import UIKit

/// Brings up the phone's keyboard without a field: every letter goes straight to the terminal.
struct KeyCatcher: UIViewRepresentable {
    let typist: Typist

    func makeUIView(context: Context) -> Catcher { Catcher(typist) }

    func updateUIView(_ view: Catcher, context: Context) {
        let wanted = typist.holds
        guard wanted != view.isFirstResponder else { return }
        // not while the view is being laid out
        Task { @MainActor in _ = wanted ? view.becomeFirstResponder() : view.resignFirstResponder() }
    }

    final class Catcher: UIView, UIKeyInput {
        private let typist: Typist
        // plain keys: nothing is corrected, and nothing is learned from what is typed
        var autocorrectionType = UITextAutocorrectionType.no
        var autocapitalizationType = UITextAutocapitalizationType.none
        var spellCheckingType = UITextSpellCheckingType.no
        var smartQuotesType = UITextSmartQuotesType.no
        var smartDashesType = UITextSmartDashesType.no
        var smartInsertDeleteType = UITextSmartInsertDeleteType.no
        var keyboardType = UIKeyboardType.asciiCapable

        init(_ typist: Typist) {
            self.typist = typist
            super.init(frame: .zero)
        }
        required init?(coder: NSCoder) { nil }

        override var canBecomeFirstResponder: Bool { typist.holds }
        var hasText: Bool { true }
        func insertText(_ text: String) { typist.type(text) }
        func deleteBackward() { typist.press("BSpace") }
    }
}
