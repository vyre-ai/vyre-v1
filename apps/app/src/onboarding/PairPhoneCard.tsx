// Phone card: one button that opens the "Add your iPhone" window, where the phone scans a code and the person types the number it shows. A Space that runs only on this computer gets an address for the phone in that window.
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { CapCall } from "../shell/session/caps.ts";
import { AddPhone } from "../places/settings/AddPhone.tsx";
import { CARD } from "./card-style.ts";
import { useNow } from "../places/chats/crew/strip.tsx";

export function PairPhoneCard({
  call,
  address,
  onPaired,
}: {
  call: CapCall;
  address: string;
  onPaired?(): void;
}): ReactElement {
  const [adding, setAdding] = useState(false);
  // the countdown reads the screen's one-second clock
  const time = useRef(0);
  time.current = useNow(adding);
  return (
    <View testID="pair-phone" style={s.col}>
      <Text style={s.dim}>Scan a code with your iPhone, then type the number it shows.</Text>
      <View style={s.row}>
        <Pressable testID="pair-add" accessibilityRole="button" onPress={() => setAdding(true)} style={s.primary}>
          <Text style={s.primaryText}>Add your iPhone</Text>
        </Pressable>
      </View>
      {adding ? (
        <AddPhone
          call={call}
          address={address}
          now={() => time.current}
          onClose={() => setAdding(false)}
          {...(onPaired ? { onDone: onPaired } : {})}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  col: { gap: 10 },
  row: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  dim: { fontSize: 12.5, color: "var(--ink-3)" as string },
  primary: CARD.primary,
  primaryText: CARD.primaryText,
});
