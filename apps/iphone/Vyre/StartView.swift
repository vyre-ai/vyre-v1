import SwiftUI

struct StartView: View {
    var body: some View {
        VStack(spacing: 8) {
            Text(AppInfo.name)
                .font(.largeTitle.bold())
                .accessibilityIdentifier("start.title")
            Text(AppInfo.versionLine)
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
    }
}
