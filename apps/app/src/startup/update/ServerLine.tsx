// One sentence at the bottom of the window when this app and the open Space's server are not on the same version: the update waits for that Space, or the app is already ahead of it. It is said only while
// that Space is open: not in another Space, not in Personal and not where no Space is open.
// It stands over every screen, old and new, because the new screens have no page for updates. OK puts it away; the same sentence is not said twice on this device.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { keep } from "./model.ts";
import type { Store } from "./model.ts";
import { subscribeKnown } from "../../shell/session/known-spaces.ts";
import { openSpace } from "../../shell/session/open-space.ts";
import { aheadOf, askServers, countedKey, holdFor } from "./servers.ts";
import type { ServerAt } from "./servers.ts";
import { subscribeUpdates, updateState } from "./store.ts";

const SAID = "vyre.update.said";
const KEEP = 20;

function said(store: Store | null): string[] {
  try {
    const v: unknown = JSON.parse(store?.getItem(SAID) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    // unreadable is nothing said yet: the sentence shows once more
    return [];
  }
}

const askAll = (): Promise<ServerAt[]> => askServers();

export function ServerLine({
  store,
  ask = askAll,
}: {
  store: Store | null;
  ask?: () => Promise<ServerAt[]>;
}): ReactElement | null {
  const { check, installing } = useSyncExternalStore(subscribeUpdates, updateState, updateState);
  const current = check?.current ?? null;
  const spaces = useSyncExternalStore(subscribeKnown, countedKey, countedKey);
  const open = useSyncExternalStore(openSpace.subscribe, openSpace.get, openSpace.get);
  /** undefined until the Spaces were asked: a sentence shown before that could change while the person reads it. */
  const [asked, setAsked] = useState<ServerAt[] | undefined>(undefined);
  const [gone, setGone] = useState<string[]>(() => said(store));
  useEffect(() => {
    if (current === null) return undefined;
    let on = true;
    void ask().then(
      (servers) => {
        if (on) setAsked(servers);
      },
      // nobody could be asked: what was known stays, and at first that is nothing
      () => undefined,
    );
    return () => {
      on = false;
    };
  }, [current, ask, spaces]);
  const here = asked?.filter((x) => x.address === open) ?? [];
  // already ahead explains what the person sees go wrong now, so it goes before an update that waits
  const line =
    installing || current === null
      ? undefined
      : [aheadOf(current, here), check?.version ? holdFor(check.version, current, here) : null].find(
          (l): l is string => l !== null && !gone.includes(l),
        );
  if (line === undefined) return null;
  const putAway = (): void => {
    const next = [...gone, line].slice(-KEEP);
    setGone(next);
    // a store that refuses: it is said again at the next start
    keep(store, SAID, JSON.stringify(next));
  };
  return (
    <View testID="server-line" accessibilityLiveRegion="polite" style={s.bar}>
      <Text style={s.text}>{line}</Text>
      <Pressable testID="server-line-ok" accessibilityRole="button" onPress={putAway}>
        <Text style={s.ok}>OK</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  bar: {
    position: "absolute",
    bottom: 140,
    alignSelf: "center",
    maxWidth: "90%",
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
  text: { fontSize: 13, flexShrink: 1, color: "var(--ink)" as string },
  ok: { fontSize: 13, fontWeight: "600", color: "var(--ink)" as string },
});
