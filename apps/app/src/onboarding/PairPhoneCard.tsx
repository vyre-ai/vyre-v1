// Phone card: one button that opens the "Add your iPhone" window, where the phone scans a code and the person types the number it shows. On an address only this computer can use (127.0.0.1, localhost) no code is made: a phone cannot open that.
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { CapCall } from "../shell/session/caps.ts";
import { phoneCanReach } from "../shell/session/reach.ts";
import { AddPhone } from "../places/settings/AddPhone.tsx";
import { phoneAddressOf } from "./phone-address.ts";
import type { PhoneAddress } from "./phone-address.ts";
import { CARD } from "./card-style.ts";
import { RADIUS } from "../../../../ui/src/tokens/radius.ts";
import { useNow } from "../places/chats/crew/strip.tsx";

export function PairPhoneCard({
  call,
  address,
  onPaired,
  onTeamSpace,
}: {
  call: CapCall;
  address: string;
  onPaired?(): void;
  onTeamSpace?(): void;
}): ReactElement | null {
  // a Space on this computer alone has nothing a phone can open, unless the computer has claimed a vyre.run name
  const [phone, setPhone] = useState<PhoneAddress | null | undefined>(phoneCanReach(address) ? null : undefined);
  const [adding, setAdding] = useState(false);
  // the countdown reads the screen's one-second clock
  const time = useRef(0);
  time.current = useNow(adding);
  useEffect(() => {
    if (phone === undefined) void phoneAddressOf(call).then(setPhone);
  }, [call, phone]);
  if (phone === undefined) return null;
  if (!phone && !phoneCanReach(address)) return <PhoneUnreachable onTeamSpace={onTeamSpace} />;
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

// This Space lives on this computer only: no relay name and no network address, so a phone has nothing to open. What is offered is what works today: a server that holds the Space.
// Not offered, on purpose: a Wi-Fi link (a phone browser gives WebCrypto, which the key bundle needs, only on https, and a bare LAN address is plain http) and a relay name (the relay
// carries the box protocol, and no name-to-HTTP gateway or name claim exists in this repo yet). Both are in team/BACKLOG.md.
function PhoneUnreachable({ onTeamSpace }: { onTeamSpace: (() => void) | undefined }): ReactElement {
  return (
    <View testID="pair-phone-local" style={s.col}>
      <Text style={s.dim}>This Space runs on this computer only, so a phone cannot reach it yet.</Text>
      {onTeamSpace ? (
        <Pressable testID="pair-team" accessibilityRole="button" onPress={onTeamSpace} style={s.choice}>
          <Text style={s.choiceTitle}>Connect a server</Text>
          <Text style={s.dim}>The Space lives on a server that is always on. Your phone opens it from anywhere.</Text>
        </Pressable>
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
  choice: {
    gap: 4,
    padding: 12,
    borderRadius: RADIUS,
    borderWidth: 1,
    borderColor: "var(--line-2)" as string,
    backgroundColor: "var(--win)" as string,
  },
  choiceTitle: { fontSize: 14, fontWeight: "500", color: "var(--ink)" as string },
});
