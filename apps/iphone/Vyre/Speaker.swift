import AVFoundation
import Observation

/// Reads one message aloud at a time, with the phone's own voice.
@MainActor @Observable
final class Speaker: NSObject, AVSpeechSynthesizerDelegate {
    private(set) var speaking: String?
    @ObservationIgnored private let voice = AVSpeechSynthesizer()
    @ObservationIgnored private var current: ObjectIdentifier?

    override init() {
        super.init()
        voice.delegate = self
    }

    func toggle(_ id: String, _ text: String) {
        let wasThis = speaking == id
        stop()
        guard !wasThis else { return }
        let words = AVSpeechUtterance(string: text)
        current = ObjectIdentifier(words)
        speaking = id
        voice.speak(words)
    }

    func stop() {
        current = nil
        speaking = nil
        voice.stopSpeaking(at: .immediate)
    }

    private func ended(_ words: ObjectIdentifier) {
        if words == current { speaking = nil }
    }

    nonisolated func speechSynthesizer(_: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let done = ObjectIdentifier(utterance)
        Task { @MainActor in self.ended(done) }
    }
}
