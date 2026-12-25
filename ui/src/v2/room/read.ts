// Read aloud on a message: when it is offered, which message is being read, and when it stops. read-aloud.ts asks for the sentences and plays them.
import { createAudioOut } from "../huddle/media.ts";
import type { AudioOut } from "../huddle/media.ts";
import { createReader } from "../read-aloud.ts";
import type { Part, Reader } from "../read-aloud.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { RoomState } from "./view.ts";

export interface RoomRead {
  /** true when the press was Read aloud */
  act(name: string, data: Record<string, string>): boolean;
  /** Another chat, the microphone, the room closing. */
  stop(): void;
}

export interface ReadRoom {
  ctx(): SurfaceCtx;
  state: RoomState;
  repaint(): void;
  /** It starts to read: the microphone closes, or it would write down what is read. */
  began(): void;
  /** Tests give a fake speaker. */
  sound?: (() => AudioOut) | undefined;
}

export function createRoomRead(o: ReadRoom): RoomRead {
  const { state } = o;
  let reader: Reader | undefined;
  const sound = o.sound ?? (typeof AudioContext === "undefined" ? undefined : () => createAudioOut(new AudioContext({ sampleRate: 16000 }) as never));
  state.read = { can: false };

  // offered only where this app can play sound and the company has a voice that speaks
  if (sound) {
    void o.ctx().data.get("room.speaks").then((can) => {
      if (can !== true) return;
      state.read = { ...state.read, can: true };
      o.repaint();
    }, () => undefined);
  }

  /** Made on the first press: a browser lets a page make sound only after one. */
  const make = (out: AudioOut): Reader =>
    createReader({
      part: (input) => o.ctx().data.act("room.read_aloud", input) as Promise<Part>,
      out,
      later: (ms, fn) => o.ctx().later(ms, fn),
      changed(now) {
        state.read = { can: true, ...(now ? { now } : {}) };
        o.repaint();
      },
      failed(sentence) {
        state.notice = sentence;
        o.repaint();
      },
    });

  return {
    act(name, data) {
      if (name !== "readaloud") return false;
      const thread = state.view?.thread.id;
      const m = state.view?.messages.find((x) => x.id === data["id"]);
      if (!sound || !thread || m?.k !== "m" || m.seq === undefined) return true;
      o.began();
      state.notice = null;
      (reader ??= make(sound())).press({ threadId: thread, messageId: m.id, seq: m.seq });
      return true;
    },
    stop: () => reader?.stop(),
  };
}
