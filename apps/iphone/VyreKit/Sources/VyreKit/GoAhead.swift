import Foundation

/// A line that is nothing but a yes, by the same rule as the server's (`isGoAhead` in lib/asked.ts; the tests here use its cases). It answers what an agent asked at that moment, so it must not go out
/// by itself long after. `names` are the agents of the chat, who may be called by name in it.
func isGoAhead(_ body: String, names: [String]) -> Bool {
  var line = body.trimmingCharacters(in: .whitespacesAndNewlines)
  guard line.utf16.count <= 120, !line.unicodeScalars.contains(where: hidden) else { return false }
  line = replace(#"\s+"#, in: line, with: " ")
  if names.isEmpty { line = replace(#"^@[\w.-]+[,:]? "#, in: line, with: "") }
  for name in names where !name.isEmpty {
    let plain = NSRegularExpression.escapedPattern(for: name)
    let dashed = NSRegularExpression.escapedPattern(for: name.replacingOccurrences(of: " ", with: "-"))
    let called = "(?:\(plain)|\(dashed))"
    line = replace("^@?\(called)[,:]? ", in: line, with: "")
    line = replace(",? @?\(called)(?=[.!]*$)", in: line, with: "")
  }
  let yes =
    "(?:yes|yep|yeah|yup|sure|ok|okay|go ahead and send (?:it|that)|go ahead|go for it|do it|please do(?: it)?|(?:please )?send (?:it|that)|sounds good|approved?|confirmed?)"
  return line.range(
    of: "^\(yes)(?:[ ,.!]+(?:\(yes)|please|thank you|thanks))*[.!]*$", options: [.regularExpression, .caseInsensitive]) != nil
}

private func hidden(_ scalar: Unicode.Scalar) -> Bool {
  switch scalar.properties.generalCategory {
  case .control, .format, .lineSeparator, .paragraphSeparator: true
  default: false
  }
}

private func replace(_ pattern: String, in text: String, with new: String) -> String {
  text.replacingOccurrences(of: pattern, with: new, options: [.regularExpression, .caseInsensitive])
}
