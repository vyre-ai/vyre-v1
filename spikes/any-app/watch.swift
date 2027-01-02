// Writes a line each time the pointer moves or another app's window comes to the front, for as long as it runs.
import CoreGraphics
import Foundation
setvbuf(stdout, nil, _IOLBF, 0)
var was = ""
while true {
  let p = CGEvent(source: nil)!.location
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  let top = all.first { ($0[kCGWindowLayer as String] as? Int) == 0 }
  let now = "pointer \(Int(p.x)),\(Int(p.y)) front \(top?[kCGWindowOwnerName as String] as? String ?? "none")"
  if now != was { print(Int(Date().timeIntervalSince1970 * 1000), now); was = now }
  usleep(15000)
}
