// The one sentence a person who used 1.0 on this device reads the first time the new screens open. Never for a new company, and never twice.
import { useState } from "react";
import type { ReactElement } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

const SEEN = "vyre.v2.seen";
interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** True once: this device opened the old screens before and has not opened the new ones. Looking is what marks them seen. */
export function upgradedHere(lastPlace: string | null, store: Store | undefined): boolean {
  try {
    if (!store || store.getItem(SEEN) !== null) return false;
    store.setItem(SEEN, "1");
    return lastPlace !== null;
  } catch {
    // a browser that refuses storage is not told anything
    return false;
  }
}

/** Called as the app loads, before any screen writes a last place: a browser with nothing from before is new and is never told, whatever the old screens write while a company is set up or joined. */
export function settleNewLook(lastPlace: string | null, store: Store | undefined): void {
  if (lastPlace === null) upgradedHere(null, store);
}

/** Asked once for each page load: the screens can be built again while the session settles, and the answer must not be lost with them. */
let thisLoad: boolean | undefined;
export const newLookThisLoad = (lastPlace: string | null, store: Store | undefined): boolean =>
  (thisLoad ??= upgradedHere(lastPlace, store));

export function NewLook({ show }: { show: boolean }): ReactElement | null {
  const [open, setOpen] = useState(show);
  if (!open) return null;
  return (
    <View testID="new-look" style={s.bar}>
      <Text style={s.text}>Vyre has a new look. Everything you had is here.</Text>
      <Pressable testID="new-look-ok" accessibilityRole="button" onPress={() => {
        thisLoad = false;
        setOpen(false);
      }}>
        <Text style={s.ok}>OK</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  bar: {
    position: "absolute",
    bottom: 84,
    alignSelf: "center",
    zIndex: 20,
    flexDirection: "row",
    gap: 14,
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "var(--line-2)" as string,
    backgroundColor: "var(--win)" as string,
  },
  text: { fontSize: 13, color: "var(--ink)" as string },
  ok: { fontSize: 13, fontWeight: "600", color: "var(--ink)" as string },
});
