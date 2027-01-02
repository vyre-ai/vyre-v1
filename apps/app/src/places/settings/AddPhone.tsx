// Settings > Sign-in and devices > Add your iPhone: the computer's side of letting a phone in. A code to scan, then the two digits the phone shows. Never the digits themselves: the person reads them off the phone.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Avatar } from "../../../../../ui/src/Avatar/index.tsx";
import { Dialog } from "../../../../../ui/src/Dialog/index.tsx";
import type { DialogAction } from "../../../../../ui/src/Dialog/index.tsx";
import { TextField } from "../../../../../ui/src/TextField/index.tsx";
import { QrCode } from "../../onboarding/QrCode.tsx";
import { ASK_FIRST, makePhoneAddress, phoneAddressOf } from "../../onboarding/phone-address.ts";
import type { PhoneAddress } from "../../onboarding/phone-address.ts";
import { phoneCanReach } from "../../shell/session/reach.ts";
import { useNow } from "../chats/crew/strip.tsx";
import { AddPhoneFlow, scanLink } from "./add-phone-flow.ts";
import type { Call, Phase, Why } from "./add-phone-flow.ts";

const ENDED: Record<Why, { title: string; line: string }> = {
  wrong_number: { title: "That is not the number", line: "Nothing was let in." },
  second_phone: { title: "Another phone scanned that code", line: "Nothing was let in." },
  expired: { title: "That code is too old", line: "Nothing was let in." },
  cancelled: { title: "That code was closed", line: "Nothing was let in." },
};

export interface PhoneWindowProps {
  phase: Phase;
  /** The text in the picture, while there is a code. */
  link: string;
  onType(text: string): void;
  onAgain(): void;
  /** Set while there is no address and nothing has been made: the person says yes first. */
  onMake?: (() => void) | undefined;
  onClose(): void;
}

/** The window for one moment of the flow. */
export function PhoneWindow({ phase, link, onType, onAgain, onMake, onClose }: PhoneWindowProps): ReactElement {
  const close: DialogAction = { label: "Close", testID: "add-phone-close", onPress: onClose };
  const again: DialogAction = { label: "Show a new code", primary: true, testID: "add-phone-again", onPress: onAgain };
  let title = "Add your iPhone";
  let actions: DialogAction[] = [close];
  let body: ReactNode;
  if (onMake) {
    body = (
      <Text style={s.line}>
        Your iPhone needs an address to reach this computer. This makes a public name ending in vyre.run.
      </Text>
    );
    actions = [close, { label: "Make the address", primary: true, testID: "add-phone-make", onPress: onMake }];
  } else if (phase.kind === "making") body = <Text style={s.line}>Making a code</Text>;
  else if (phase.kind === "failed") {
    body = (
      <Text accessibilityRole="alert" style={s.line}>
        {phase.say ?? "Could not make a code. Check your connection and try again."}
      </Text>
    );
    actions = [close, { ...again, label: "Try again" }];
  } else if (phase.kind === "code") {
    body = (
      <>
        <Text style={s.line}>
          Open Vyre on your iPhone and press <Text style={s.strong}>Scan the code</Text>.
        </Text>
        <View>
          <QrCode text={link} size={232} label="Code to add your iPhone" />
        </View>
        <Text style={s.small}>
          Works once. A new one in {phase.left} {phase.left === 1 ? "second" : "seconds"}.
        </Text>
        <View style={s.bar} aria-hidden>
          <View style={[s.barLeft, { width: `${Math.min(100, Math.round((phase.left / 60) * 100))}%` }]} />
        </View>
      </>
    );
  } else if (phase.kind === "number") {
    title = "Let your iPhone in?";
    actions = [{ label: "Not me", testID: "add-phone-no", onPress: onClose }];
    body = <Digits phase={phase} onType={onType} />;
  } else if (phase.kind === "in") {
    title = "Your iPhone is in";
    actions = [{ label: "Done", primary: true, testID: "add-phone-done", onPress: onClose }];
    body = <Text style={s.line}>{phase.deviceName} can now read and write your chats.</Text>;
  } else {
    title = ENDED[phase.why].title;
    actions = [close, again];
    body = (
      <>
        <Avatar kind="assistant" name="Chief of Staff" size={64} />
        <Text style={s.line}>{ENDED[phase.why].line}</Text>
      </>
    );
  }
  return (
    <Dialog title={title} testID="add-phone" width={400} fill onClose={onClose} actions={actions}>
      <View style={s.center} accessibilityLiveRegion="polite">
        {body}
      </View>
    </Dialog>
  );
}

/** Two boxes over one real field, so typing, pasting and a screen reader all work as in any field. */
function Digits({ phase, onType }: { phase: Extract<Phase, { kind: "number" }>; onType(text: string): void }) {
  return (
    <>
      <Avatar kind="assistant" name="Chief of Staff" size={64} state="waiting" />
      <Text style={s.line}>Type the number your iPhone shows.</Text>
      <View style={s.digits}>
        {/* ui-rows-lint: not a list (the two boxes of a two-digit number) */}
        {[0, 1].map((i) => (
          <View key={i} style={[s.box, i === Math.min(phase.digits.length, 1) && s.boxOn]}>
            <Text style={s.digit}>{phase.digits[i] ?? ""}</Text>
          </View>
        ))}
        <TextField
          testID="add-phone-number"
          accessibilityLabel="The number your iPhone shows"
          value={phase.digits}
          onChangeText={onType}
          editable={!phase.sending}
          inputMode="numeric"
          maxLength={2}
          autoFocus
          caretHidden
          style={s.field}
        />
      </View>
      {phase.error ? (
        <Text accessibilityRole="alert" style={s.error}>
          {phase.error}
        </Text>
      ) : (
        <Text style={s.small}>{phase.deviceName} can then read and write your chats.</Text>
      )}
    </>
  );
}

export interface AddPhoneProps {
  call: Call;
  /** The Space's own address: where this window reaches its server. */
  address: string;
  now(): number;
  onClose(): void;
  /** The phone got in, and the person closed the window. */
  onDone?(): void;
}

/** The live window: finds the address a phone can open, or has the computer make one, then runs the flow while it is open. */
export function AddPhone({ call, address, now, onClose, onDone }: AddPhoneProps): ReactElement {
  const [flow] = useState(() => new AddPhoneFlow(call, now));
  const phase = useSyncExternalStore(flow.subscribe, flow.snapshot, flow.snapshot);
  // null: the address itself works for a phone. undefined: still looking, or being made. A text: there is none, and why.
  const [via, setVia] = useState<PhoneAddress | string | null | undefined>(undefined);
  const open = useRef(true);
  // the person pressed Make the address: a later try does not ask again
  const yes = useRef(false);
  // a pause lasts until the next beat of this window, or until it closes
  const pausing = useRef<Array<() => void>>([]);
  const wait = (): Promise<void> => new Promise((done) => void pausing.current.push(done));
  const goOn = (): void => pausing.current.splice(0).forEach((done) => done());
  const find = async (): Promise<void> => {
    setVia(undefined);
    let next: PhoneAddress | string | null;
    // this computer alone opens the address: a phone needs a name, and the computer has to be online under it
    if (!phoneCanReach(address)) next = await makePhoneAddress(call, { now, wait, open: () => open.current, askFirst: !yes.current });
    // a claimed name wins: it opens from anywhere, the local address only on the same network
    else next = await phoneAddressOf(call);
    if (!open.current) return;
    setVia(next);
    if (typeof next !== "string") void flow.start();
  };
  useEffect(() => {
    open.current = true;
    void find();
    return () => {
      open.current = false;
      goOn();
      void flow.close();
    };
  }, []);
  // the screen's one-second beat; the time itself always comes from `now`
  const beat = useNow(true);
  useEffect(() => {
    goOn();
    void flow.tick();
  }, [beat]);
  const link =
    phase.kind === "code" && typeof via !== "string"
      ? scanLink(via ? via.url : address, phase.secret, via ? via.boxKey : undefined)
      : "";
  return (
    <PhoneWindow
      phase={typeof via === "string" ? { kind: "failed", say: via } : phase}
      onMake={
        via === ASK_FIRST
          ? () => {
              yes.current = true;
              void find();
            }
          : undefined
      }
      link={link}
      onType={(text) => void flow.type(text)}
      onAgain={() => void (typeof via === "string" ? find() : flow.start())}
      onClose={() => {
        onClose();
        if (phase.kind === "in") onDone?.();
      }}
    />
  );
}

const s = StyleSheet.create({
  center: { alignItems: "center", gap: 14, paddingVertical: 4 },
  line: { fontSize: 14, lineHeight: 20, textAlign: "center", color: "var(--ink-2)" as string },
  small: { fontSize: 12.5, textAlign: "center", color: "var(--ink-3)" as string, fontVariant: ["tabular-nums"] },
  error: { fontSize: 12.5, textAlign: "center", color: "var(--danger)" as string },
  strong: { fontWeight: "600", color: "var(--ink)" as string },
  bar: {
    alignSelf: "stretch",
    height: 3,
    marginHorizontal: 40,
    borderRadius: 2,
    overflow: "hidden",
    backgroundColor: "var(--line)" as string,
  },
  barLeft: { height: 3, backgroundColor: "var(--ink)" as string },
  digits: { flexDirection: "row", gap: 10 },
  box: {
    width: 64,
    height: 76,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "var(--field)" as string,
    borderWidth: 2,
    borderColor: "var(--field-line)" as string,
  },
  boxOn: { borderColor: "var(--accent)" as string },
  digit: { fontSize: 40, fontWeight: "600", color: "var(--ink)" as string },
  field: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, height: 76, opacity: 0 },
});
