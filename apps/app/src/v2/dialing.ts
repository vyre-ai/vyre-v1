// The call card of the new screens over the Space's audio device: the controller that drives a call, the server's record of it, and the card that shows it.
import { createPhoneController, type PhoneController, type PhoneDeviceLike } from "../../../../ui/src/Softphone/index.tsx";
import { mountDialer } from "../../../../ui/src/v2/dialer/dialer.ts";
import { numbersOf, phoneHooks, prettyNumber, type NumbersOut } from "../../../../ui/src/Softphone/hooks.ts";
import { setDialDoor } from "./dial-door.ts";

type Runtime = { call(cap: string, input: Record<string, unknown>): Promise<unknown> };

/** A controller whose calls the server knows about: which call is on, and that one the other side ended is still saved. */
export function phoneController(device: PhoneDeviceLike, runtime: Runtime, from: () => string, lost: () => void = () => {}): PhoneController {
  const call: { id?: string } = {};
  const say = async (cap: string, input: unknown): Promise<unknown> => runtime.call(cap, input as Record<string, unknown>);
  // a call that comes in carries the id the server opened for it
  const watched: PhoneDeviceLike = {
    connect: (o) => device.connect(o),
    destroy: () => device.destroy(),
    on: (ev, h) =>
      device.on(ev, (c) => {
        if (c.parameters.CallSid) call.id = c.parameters.CallSid;
        h(c);
      }),
  };
  const controller = createPhoneController(
    watched,
    phoneHooks(say, {
      numberId: from,
      callId: () => call.id,
      setCallId: (id) => {
        call.id = id;
      },
      contactId: () => undefined,
    }),
  );
  controller.subscribe((s) => {
    if (s.phase === "ended" && s.ended?.reason === "remote" && call.id) void say("telephony.hangup", { callId: call.id }).catch(() => lost());
    if (s.phase === "ended" || s.phase === "idle") delete call.id;
  });
  return controller;
}

/** Puts the card on the page. Without a device the card still opens and says calls are not set up. Returns the way to take it away. */
export function startDialing(body: HTMLElement, theme: () => string, runtime: Runtime, device: PhoneDeviceLike | undefined): () => void {
  let from = "";
  const controller = device ? phoneController(device, runtime, () => from, () => dialer.tell("The call ended, but it was not saved to the call history.")) : null;
  const dialer = mountDialer(body, theme, {
    controller,
    numbers: async () => numbersOf((await runtime.call("telephony.number.list", {})) as NumbersOut),
    from: (id) => {
      from = id;
    },
    pretty: prettyNumber,
  });
  const clock = setInterval(() => { // standard-ok: counts the running time of a call on this page, there is no scheduler in the browser
    const phase = controller?.state().phase;
    if (phase === "live" || phase === "held") controller?.tick();
  }, 1000);
  setDialDoor(dialer.open);
  return () => {
    setDialDoor(null);
    clearInterval(clock);
    dialer.destroy();
  };
}
