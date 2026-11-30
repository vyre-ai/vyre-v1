// The browser area when its start was refused or has given up (owner, 30 Nov 2026): one centred state in place of the skeleton, a quiet browser icon (not an error red), the title, the reason under it and
// Try again as the one button. While the desk is starting it again by itself it is a small spinner in the same spot. The Desk and the BrowserSheet draw this same component.
import type { ReactElement } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Icon, TextButton } from "./parts.tsx";

/** The bar words of a start that is over (refused or given up) and the one that is being tried again by itself. */
export const AGAIN_NOTE = "Starting it again...";
export const startOver = (bar: { tone: string; action: string | null }): boolean =>
  bar.tone === "bad" && bar.action === "retry";

export function BrowserNotStarted({
  title,
  note,
  busy,
  onRetry,
}: {
  title: string;
  note?: string | undefined;
  busy: boolean;
  onRetry(): void;
}): ReactElement {
  const again = note === AGAIN_NOTE;
  return (
    <View style={st.wrap} testID="browser-not-started" accessibilityLiveRegion="polite">
      {again ? (
        <ActivityIndicator size="small" color="var(--ink-3)" testID="browser-starting-again" />
      ) : (
        <View style={st.tile}>
          <Icon name="globe" size={22} color="var(--ink-3)" />
        </View>
      )}
      <Text accessibilityRole="header" style={st.title}>
        {title}
      </Text>
      {note ? <Text style={st.note}>{note}</Text> : null}
      {again ? null : <TextButton label="Try again" primary disabled={busy} onPress={onRetry} testID="browser-retry" />}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 24 },
  tile: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "var(--sunk)" as string,
    marginBottom: 2,
  },
  title: { fontSize: 15, fontWeight: "600", color: "var(--ink)" as string, textAlign: "center" },
  note: { fontSize: 13, lineHeight: 19, color: "var(--ink-3)" as string, textAlign: "center", maxWidth: 420 },
});
