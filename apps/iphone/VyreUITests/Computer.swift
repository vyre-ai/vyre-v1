import CryptoKit
import Foundation

/// The person's computer, signed in at the same Vyre.
struct Computer {
    private let server: String
    private var token = ""

    init(_ server: String, _ user: String, _ password: String) async throws {
        self.server = server
        let answer = try await call("identity/sign_in", ["username": user, "password": password, "deviceName": "Test Mac", "deviceClass": "desktop"])
        token = (answer["session"] as? [String: Any])?["token"] as? String ?? ""
    }

    func show() async throws -> (id: String, text: String) {
        let made = try await call("identity/scan_start", [:])
        return (made["scanId"] as? String ?? "", "\(server)/#scan=\(made["secret"] as? String ?? "")")
    }

    func type(_ number: String, _ id: String) async throws -> String {
        try await call("identity/scan_approve", ["scanId": id, "number": number])["state"] as? String ?? ""
    }

    func close(_ id: String) async throws { _ = try await call("identity/scan_cancel", ["scanId": id]) }

    /// From now on a sign-in needs the numbers of an authenticator app too. Its secret.
    func asksForNumbers() async throws -> String {
        let begun = try await call("identity/totp_begin", [:])
        let secret = URLComponents(string: begun["setupUri"] as? String ?? "")?.queryItems?.first { $0.name == "secret" }?.value ?? ""
        _ = try await call("identity/totp_confirm", ["enrolmentId": begun["enrolmentId"] ?? "", "code": Self.numbers(secret, later: 0)])
        return secret
    }

    func asksNoMore(_ password: String) async throws { _ = try await call("identity/totp_remove", ["password": password]) }

    /// What an authenticator app shows.
    static func numbers(_ secret: String, later: UInt64) -> String {
        let letters = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")
        let bits = secret.uppercased().compactMap { letters.firstIndex(of: $0) }.map { String(repeating: "0", count: 5 - String($0, radix: 2).count) + String($0, radix: 2) }.joined()
        let key = stride(from: 0, to: bits.count / 8 * 8, by: 8).map { at in
            UInt8(bits.dropFirst(at).prefix(8), radix: 2) ?? 0
        }
        let step = (UInt64(Date().timeIntervalSince1970) / 30 + later).bigEndian
        let mark = Array(HMAC<Insecure.SHA1>.authenticationCode(for: withUnsafeBytes(of: step) { Data($0) }, using: SymmetricKey(data: key)))
        let at = Int(mark[19] & 15)
        let value = mark[at..<at + 4].reduce(UInt32(0)) { $0 << 8 | UInt32($1) } & 0x7FFF_FFFF
        return String(format: "%06u", value % 1_000_000)
    }

    /// One call of the server: "identity/scan_start".
    @discardableResult
    func call(_ path: String, _ input: [String: Any]) async throws -> [String: Any] {
        var request = URLRequest(url: URL(string: "\(server)/v1/\(path)")!)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: input)
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        if !token.isEmpty { request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization") }
        let (data, _) = try await URLSession.shared.data(for: request)
        let answer = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard let good = answer?["data"] as? [String: Any] else { throw NSError(domain: "\(path): \(String(decoding: data, as: UTF8.self))", code: 1) }
        return good
    }
}
