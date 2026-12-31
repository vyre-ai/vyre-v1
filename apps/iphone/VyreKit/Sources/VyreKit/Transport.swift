import Foundation
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// One web request. Behind a protocol, so a test can cut the line.
public protocol Transport: Sendable {
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

/// The phone's own networking. It keeps nothing on disk and follows no redirect: a redirect would carry the sign-in to an address the person did not choose.
public final class WebTransport: NSObject, Transport, URLSessionTaskDelegate {
  private let session: URLSession

  public init(timeout: TimeInterval = 30) {
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = timeout
    // a server in the own network speaks HTTP/1: a slow search must not hold back the words of a chat
    config.httpMaximumConnectionsPerHost = 16
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.httpShouldSetCookies = false
    config.urlCache = nil
    session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
  }

  deinit { session.invalidateAndCancel() }

  public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    let (data, response) = try await session.data(for: request)
    guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    return (data, response)
  }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _: URLSession, task _: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse, newRequest _: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}
