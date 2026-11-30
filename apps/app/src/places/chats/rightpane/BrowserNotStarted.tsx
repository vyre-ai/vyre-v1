// The browser area when its start was refused or has given up (owner, 30 Nov 2026): one centred state in place of the skeleton, a quiet browser icon (not an error red), the title, the reason under it and
// Try again as the one button. While the desk is starting it again by itself it is a small spinner in the same spot. The Desk and the BrowserSheet draw this same component.
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Icon, TextButton } from "./parts.tsx";
import type { BrowserData } from "./work-model.ts";

/** The bar words of a start that is over (refused or given up) and the one that is being tried again by itself. */
export const AGAIN_NOTE = "Starting it again...";
export const startOver = (bar: { tone: string; action: string | null }): boolean =>
  bar.tone === "bad" && bar.action === "retry";

/** Where this person may add a computer (BrowserData.setup): undefined while it is asked, null when they may not. */
export function useSetup(
  data: BrowserData | undefined,
  wanted: boolean,
): { label: string; open(): void } | null | undefined {
  const [got, setGot] = useState<{ label: string; open(): void } | null | undefined>(undefined);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    if (!data?.setup) {
      setGot(null);
      return undefined;
    }
    void data.setup().then(
      (r) => live && setGot(r),
      () => live && setGot(null),
    );
    return () => {
      live = false;
    };
  }, [data, wanted]);
  return got;
}

export const ASK_ADMIN = "Ask an admin to add one.";

export function BrowserNotStarted({
  title,
  note,
  busy,
  onRetry,
  needsSetup,
  setup,
  denied,
}: {
  title: string;
  note?: string | undefined;
  busy: boolean;
  onRetry(): void;
  /** The one button when the way on is a place to go (add a computer) rather than another try. */
  setup?: { label: string; open(): void } | null | undefined;
  /** The person may not open this computer: the words say so and who to ask; no button, since another try cannot change it. */
  denied?: boolean | undefined;
  /** The way on is a computer to add, not another try: the button is the setup one, or none (and the words say to ask an admin) when this person may not add one. */
  needsSetup?: boolean;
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
      {note ? <Text style={st.note}>{needsSetup && setup === null ? `${note} ${ASK_ADMIN}` : note}</Text> : null}
      {again || denied ? null : needsSetup ? (
        setup ? (
          <TextButton label={setup.label} primary disabled={busy} onPress={setup.open} testID="browser-setup" />
        ) : null
      ) : (
        <TextButton label="Try again" primary disabled={busy} onPress={onRetry} testID="browser-retry" />
      )}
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
