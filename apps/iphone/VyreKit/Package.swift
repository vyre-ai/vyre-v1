// swift-tools-version: 6.0
import PackageDescription

// Everything under the iPhone app that has no screen. It builds and is tested on Linux too, so nothing here may import UIKit or SwiftUI.
let package = Package(
  name: "VyreKit",
  platforms: [.iOS(.v17), .macOS(.v14)],
  products: [.library(name: "VyreKit", targets: ["VyreKit"])],
  targets: [
    .target(name: "VyreKit"),
    .testTarget(name: "VyreKitTests", dependencies: ["VyreKit"]),
  ]
)
