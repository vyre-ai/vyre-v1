// What a call needs from the server, shared by the call screens: the numbers to call from and the actions around the sound. Pure, so the tests read it without drawing anything.
import { mintUuid } from "../../../lib/ids.ts";
import type { CapMap } from "../../../generated/types.ts";
import type { PhoneHooks, SoftphoneNumber, TransferTarget } from "./index.tsx";

export type NumbersOut = CapMap["telephony.number.list"]["out"];
export type CallOut = CapMap["telephony.hangup"]["out"]["call"];

/** `+14155550132` as `+1 415 555 0132`; anything that is not a North American number stays as it is. */
export function prettyNumber(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164.replace(/\s/g, ""));
  return m ? `+1 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

/** The numbers a person may call from: the ones that carry voice. */
export function numbersOf(out: NumbersOut | null): SoftphoneNumber[] {
  return (out?.numbers ?? [])
    .filter((n) => n.capabilities.includes("voice"))
    .map((n) => ({ id: n.id, label: n.displayName ?? n.title, num: prettyNumber(n.e164) }));
}

export interface PhoneIds {
  /** The number the person calls from. */
  numberId(): string;
  /** The call the server opened for this dial, once it answered. */
  callId(): string | undefined;
  setCallId(id: string): void;
  /** The contact the dialled number belongs to, when the dialer knew it. */
  contactId(): string | undefined;
}

const key = (): string => mintUuid();

/** The server actions around the media path: each runs one telephony capability and keeps the dial's call id for the rest. */
export function phoneHooks(
  call: (cap: string, input: unknown) => Promise<unknown>,
  ids: PhoneIds,
  o: {
    targets?: readonly (TransferTarget & { id: string; kind2: "person" | "agent" })[];
    onHungUp?: (c: CallOut) => void;
  } = {},
): PhoneHooks {
  const need = (): string => {
    const id = ids.callId();
    if (!id) throw new Error("There is no call to do that on.");
    return id;
  };
  return {
    async dial(to) {
      const out = (await call("telephony.dial", {
        numberId: ids.numberId(),
        to,
        ...(ids.contactId() ? { contactId: ids.contactId() } : {}),
        idempotencyKey: key(),
      })) as { callId: string; params: Record<string, string> };
      ids.setCallId(out.callId);
      return out.params;
    },
    async hold(held) {
      await call("telephony.hold", { callId: need(), hold: held });
    },
    async transfer(name) {
      const t = o.targets?.find((x) => x.name === name);
      if (!t) throw new Error(`${name} cannot take a call.`);
      await call("telephony.transfer", { callId: need(), to: { kind: t.kind2, id: t.id }, mode: "warm" });
    },
    async record(start) {
      await call(
        "telephony.record",
        start ? { callId: need(), action: "start", consent: { announced: true } } : { callId: need(), action: "stop" },
      );
      return { consentLogged: start };
    },
    hangup() {
      const id = ids.callId();
      if (!id) return;
      void call("telephony.hangup", { callId: id }).then((out) => o.onHungUp?.((out as { call: CallOut }).call));
    },
  };
}
