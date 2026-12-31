import AVFoundation
import Observation
import Speech

/// Words spoken to the phone, written by the system's own speech. The sound is not kept.
@MainActor @Observable
final class Dictation {
    private(set) var listening = false
    private(set) var trouble: String?
    @ObservationIgnored private var heard = false
    @ObservationIgnored private var engine: AVAudioEngine?
    @ObservationIgnored private var request: SFSpeechAudioBufferRecognitionRequest?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?

    /// Writes what is heard after the words that are there. It stops by itself when nothing more is said.
    func start(after words: String, write: @escaping @MainActor (String) -> Void) {
        guard !listening else { return }
        trouble = nil
        listening = true
        Task {
            guard await Self.mayHear() else { return fail("Allow the microphone and speech for Vyre in the iPhone's Settings.") }
            guard listening else { return }
            do {
                try begin(words.isEmpty || words.hasSuffix(" ") ? words : words + " ", write)
            } catch {
                fail("The microphone could not be opened.")
            }
        }
    }

    func stop() {
        guard listening else { return }
        listening = false
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        request?.endAudio()
        task?.finish()
        (engine, request, task) = (nil, nil, nil)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func fail(_ words: String) {
        stop()
        listening = false
        trouble = words
    }

    private func begin(_ had: String, _ write: @escaping @MainActor (String) -> Void) throws {
        guard let hearing = (Self.language.flatMap { SFSpeechRecognizer(locale: Locale(identifier: $0)) } ?? SFSpeechRecognizer()) ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US")), hearing.isAvailable else {
            return fail("The iPhone can not write speech now.")
        }
        let audio = AVAudioSession.sharedInstance()
        try audio.setCategory(.record, mode: .measurement, options: .duckOthers)
        try audio.setActive(true, options: .notifyOthersOnDeactivation)
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        // what the phone can write by itself does not leave it
        if hearing.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0 else { return fail("The microphone could not be opened.") }
        input.installTap(onBus: 0, bufferSize: 1024, format: format, block: Self.pass(to: request))
        engine.prepare()
        try engine.start()
        (self.engine, self.request) = (engine, request)
        heard = false
        task = hearing.recognitionTask(with: request, resultHandler: Self.told { [weak self] text, over, wrong in
            // words that come after the end belong to a box that may have been sent
            guard let self, self.listening else { return }
            if let text, !text.isEmpty {
                self.heard = true
                write(had + text)
            }
            guard over else { return }
            if let wrong, !self.heard { self.fail(wrong) } else { self.stop() }
        })
    }

    // MARK: - the language, picked in Settings

    static var language: String? {
        get { UserDefaults.standard.string(forKey: "voice") }
        set { UserDefaults.standard.set(newValue, forKey: "voice") }
    }

    static var languages: [String] { SFSpeechRecognizer.supportedLocales().map(\.identifier).sorted { name(of: $0) < name(of: $1) } }
    static func name(of id: String) -> String { Locale.current.localizedString(forIdentifier: id) ?? id }
    static var languageName: String { language.map(name) ?? "As this iPhone" }

    // both are called on the system's own threads
    nonisolated private static func pass(to request: SFSpeechAudioBufferRecognitionRequest) -> AVAudioNodeTapBlock {
        { buffer, _ in request.append(buffer) }
    }

    nonisolated private static func told(_ hear: @escaping @MainActor (String?, Bool, String?) -> Void) -> @Sendable (SFSpeechRecognitionResult?, (any Error)?) -> Void {
        { result, error in
            let (text, over) = (result?.bestTranscription.formattedString, error != nil || result?.isFinal == true)
            // 1110 is the system's number for silence
            let wrong = (error as NSError?).map { $0.code == 1110 ? "Nothing was heard." : "The iPhone can not write speech now." }
            Task { @MainActor in hear(text, over, wrong) }
        }
    }

    nonisolated private static func mayHear() async -> Bool {
        let speech = await withCheckedContinuation { to in
            SFSpeechRecognizer.requestAuthorization { to.resume(returning: $0 == .authorized) }
        }
        guard speech else { return false }
        return await AVAudioApplication.requestRecordPermission()
    }
}
