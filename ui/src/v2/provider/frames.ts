// The built-in stream session.frames: the other frames that travel over the app's open sync socket, for the surfaces that need them (live huddles: hsig, hroster, haudio, hcut, hstart, hend). Read-only: nothing is sent up this way.
// ctx.data.stream("session.frames", { types: ["hsig", "hroster"] }, { frame, state }) gives each frame of those types, as the JSON object the server sent ({ t: "hsig", huddleId, from, kind, data }).
// No new socket and no ticket. Only the kinds in FRAME_TYPES can be asked for (and a surface can only listen): the socket also carries frames that are not a surface's business (changes, turns, typing), and those never reach one.
import type { StreamHandle, StreamHandlers } from "../surface.ts";

/** The frame kinds a surface may receive through session.frames. */
export const FRAME_TYPES: readonly string[] = ["hsig", "hroster", "haudio", "hcut", "hstart", "hend"];

export interface Frame {
  t: string;
  [k: string]: unknown;
}

/** What the live provider needs of the app (the runtime's `frames`). */
export interface FramesSource {
  subscribe(listener: (f: Frame) => void): () => void;
}

export function openFramesStream(src: FramesSource | undefined, input: unknown, on: StreamHandlers): StreamHandle {
  const asked = (input as { types?: unknown } | null | undefined)?.types;
  const types = Array.isArray(asked)
    ? asked.filter((t): t is string => typeof t === "string" && FRAME_TYPES.includes(t))
    : [];
  if (!src || types.length === 0) {
    on.state("unavailable");
    return { send() {}, close() {} };
  }
  const want = new Set(types);
  let closed = false;
  on.state("open");
  const off = src.subscribe((f) => {
    if (!closed && typeof f?.t === "string" && want.has(f.t)) on.frame(f);
  });
  return {
    // read-only: the server accepts no client frame but typing; a huddle's signals go through the huddles.signal action
    send() {},
    close() {
      if (closed) return;
      closed = true;
      off();
      on.state("closed");
    },
  };
}
