// What one viewer is sent. A viewer that says {t:"view"} gets numbered frames and never more than a few ahead of what it has said it saw, so a slow line shows an old picture for one trip and
// not for seconds; and it gets video when it can play it. A viewer that says nothing gets every JPEG as before. Each frame then is [kind][number, 4 bytes][bytes].
import { sleep } from "../../agent-computer/agentd/errors.ts";
import { jpegSize } from "./video.ts";
import type { Encoder, Size, StartEncoder } from "./video.ts";

export const KIND = { jpeg: 0, key: 1, delta: 2 } as const;
/** How many frames may be on their way. At 20 pictures a second this keeps the full rate on a line of 400 ms there and back. */
export const AHEAD = 8;
/** And how much they may weigh: eight whole pictures on a thin line are seconds of it. One frame always goes, however big. */
export const AHEAD_BYTES = 160_000;
/** How long the page must be still before one sharp picture follows the video, and after how many video frames that is worth it. */
export const SHARP_MS = 700;
const SHARP_AFTER = 5;
/** How often one viewer may say what it wants: once, and once more when its video broke. Each may start a process, and watching alone is enough to ask. */
export const VIEW_ASKS = 3;
/** Encoders at once in one browser service: each is a process with its own memory. Past this a viewer gets pictures. */
export const MAX_ENCODERS = 4;

let encoders = 0;

export interface Feed {
  /** A new picture of the page. A sharp one is full size and goes as a picture, never into the video. */
  picture(jpeg: Buffer, sharp?: boolean): void;
  /** The viewer asked for numbered frames, as video or not. */
  view(video: boolean): void;
  /** The viewer got the frame with this number. */
  seen(n: number): void;
  close(): void;
}

export function createFeed(send: (bytes: Buffer) => void, start: StartEncoder | null, sharpMs = SHARP_MS): Feed {
  let asks = 0;
  let paced = false;
  let wanted = false;
  let broken = false;
  let encoder: { e: Encoder; size: Size } | null = null;
  let sent = 0;
  let seenTo = 0;
  /** What is on its way: each frame's number and size. */
  let onWay: Array<{ n: number; size: number; spare: boolean }> = [];
  /** Given to the encoder, not yet out of it. */
  let inside = 0;
  let held: { jpeg: Buffer; sharp: boolean } | null = null;
  let last: { jpeg: Buffer; sharp: boolean } | null = null;
  let sinceSharp = 0;
  /** Counts the waits for stillness: only the last one may send. */
  let still = 0;
  let closed = false;

  const frame = (kind: number, data: Buffer, spare = false): void => {
    const head = Buffer.alloc(5);
    head[0] = kind;
    head.writeUInt32BE(++sent, 1);
    onWay.push({ n: sent, size: data.length, spare });
    send(Buffer.concat([head, data]));
  };
  const stopEncoder = (): void => {
    if (!encoder) return;
    encoder.e.close();
    encoder = null;
    encoders -= 1;
    inside = 0;
  };
  const failed = (): void => {
    broken = true;
    stopEncoder();
    if (last && !closed) frame(KIND.jpeg, last.jpeg);
  };
  /** The encoder for this picture's size, or null when this viewer gets pictures. */
  const encoderFor = (jpeg: Buffer): Encoder | null => {
    if (!wanted || broken || !start) return null;
    const size = jpegSize(jpeg);
    if (!size) return null;
    if (encoder && (encoder.size.width !== size.width || encoder.size.height !== size.height)) stopEncoder();
    if (!encoder) {
      if (encoders >= MAX_ENCODERS) return null;
      encoders += 1;
      const mine: { e: Encoder; size: Size } = { e: { push: () => undefined, close: () => undefined }, size };
      encoder = mine;
      mine.e = start(
        size,
        (c) => {
          if (encoder !== mine || closed) return;
          if (!c.spare) inside = Math.max(0, inside - 1);
          frame(c.key ? KIND.key : KIND.delta, c.data, c.spare);
        },
        () => {
          if (encoder === mine) failed();
        },
      );
    }
    return encoder.e;
  };
  const sharpen = (): void => {
    const mine = ++still;
    void sleep(sharpMs).then(() => {
      if (mine !== still || closed || sinceSharp < SHARP_AFTER || !last) return;
      sinceSharp = 0;
      frame(KIND.jpeg, last.jpeg);
    });
  };
  const go = ({ jpeg, sharp }: { jpeg: Buffer; sharp: boolean }): void => {
    if (sharp) {
      // the soft frame that would follow on stillness must not cover it
      still += 1;
      sinceSharp = 0;
      return frame(KIND.jpeg, jpeg);
    }
    const e = encoderFor(jpeg);
    if (!e) return frame(KIND.jpeg, jpeg);
    inside += 1;
    sinceSharp += 1;
    e.push(jpeg);
    sharpen();
  };
  const next = (): void => {
    // a spare frame is not a picture: counted as one, it would halve the rate on a long line
    if (!held || closed || onWay.filter((f) => !f.spare).length + inside >= AHEAD || onWay.reduce((sum, f) => sum + f.size, 0) >= AHEAD_BYTES) return;
    const now = held;
    held = null;
    go(now);
  };

  return {
    picture(jpeg, sharp = false) {
      if (closed) return;
      last = { jpeg, sharp };
      if (!paced) return send(jpeg);
      // only the newest waits; a picture that was passed over was never encoded, so the video stays whole
      held = last;
      next();
    },
    view(video) {
      if (closed || asks >= VIEW_ASKS) return;
      asks += 1;
      paced = true;
      wanted = video;
      seenTo = sent;
      onWay = [];
      held = null;
      stopEncoder();
      if (last) go(last);
    },
    seen(n) {
      if (!Number.isInteger(n) || n <= seenTo || n > sent) return;
      seenTo = n;
      onWay = onWay.filter((f) => f.n > n);
      next();
    },
    close() {
      closed = true;
      held = null;
      stopEncoder();
    },
  };
}
