// Settings > Sign-in and devices > Connect a terminal: a one-time code that `vyre login` on the person's computer asks for. Making the code is the yes.
import { useEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Dialog } from "../../../../../ui/src/Dialog/index.tsx";
import type { DialogAction } from "../../../../../ui/src/Dialog/index.tsx";
import type { Call } from "./add-phone-flow.ts";

export type TerminalCode = { kind: "making" } | { kind: "code"; code: string } | { kind: "failed" };

/** The window for one moment: making the code, showing it, or saying it could not be made. */
export function TerminalWindow({
  state,
  address,
  onAgain,
  onClose,
}: {
  state: TerminalCode;
  address: string;
  onAgain(): void;
  onClose(): void;
}): ReactElement {
  const done: DialogAction = { label: state.kind === "code" ? "Done" : "Close", testID: "terminal-close", onPress: onClose };
  let actions: DialogAction[] = [done];
  let body: ReactNode;
  if (state.kind === "making") body = <Text style={s.line}>Making a code</Text>;
  else if (state.kind === "failed") {
    body = (
      <Text accessibilityRole="alert" style={s.line}>
        Could not make a code. Check your connection and try again.
      </Text>
    );
    actions = [done, { label: "Try again", primary: true, testID: "terminal-again", onPress: onAgain }];
  } else
    body = (
      <>
        <Text style={s.line}>On your computer, run this in a terminal:</Text>
        <Text selectable style={s.command} testID="terminal-command">
          vyre login {address.replace(/^https:\/\//, "")}
        </Text>
        <Text style={s.line}>When it asks for a code, type:</Text>
        <Text selectable style={s.code} testID="terminal-code">
          {state.code}
        </Text>
        <Text style={s.small}>Works once, for 10 minutes. It can only read and chat as you. Everything else stays in the app. Sign it out here any time.</Text>
      </>
    );
  return (
    <Dialog title="Connect a terminal" testID="connect-terminal-window" width={420} onClose={onClose} actions={actions}>
      <View style={s.center} accessibilityLiveRegion="polite">
        {body}
      </View>
    </Dialog>
  );
}

let seq = 0;

export function ConnectTerminal({ call, clock, address, onClose }: { call: Call; clock(): { now: number }; address: string; onClose(): void }): ReactElement {
  const [state, setState] = useState<TerminalCode>({ kind: "making" });
  const open = useRef(true);
  const make = (): void => {
    setState({ kind: "making" });
    void call("identity.pair_create", { purpose: "daemon", idempotencyKey: `terminal-${clock().now.toString(36)}-${++seq}` }).then(
      (o) => {
        const code = (o as { code?: unknown } | null)?.code;
        if (open.current) setState(typeof code === "string" ? { kind: "code", code } : { kind: "failed" });
      },
      () => {
        if (open.current) setState({ kind: "failed" });
      },
    );
  };
  useEffect(() => {
    open.current = true;
    make();
    return () => {
      open.current = false;
    };
  }, []);
  return <TerminalWindow state={state} address={address} onAgain={make} onClose={onClose} />;
}

const s = StyleSheet.create({
  center: { alignItems: "center", gap: 10, paddingVertical: 4 },
  line: { fontSize: 14, lineHeight: 20, textAlign: "center", color: "var(--ink-2)" as string },
  command: {
    alignSelf: "stretch",
    fontFamily: "var(--mono)" as string,
    fontSize: 13,
    textAlign: "center",
    padding: 10,
    borderRadius: 10,
    backgroundColor: "var(--field)" as string,
    color: "var(--ink)" as string,
  },
  code: { fontFamily: "var(--mono)" as string, fontSize: 24, letterSpacing: 2, fontWeight: "600", color: "var(--ink)" as string },
  small: { fontSize: 12.5, textAlign: "center", color: "var(--ink-3)" as string },
});
