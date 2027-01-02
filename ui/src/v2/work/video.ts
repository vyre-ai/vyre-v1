// The agent's browser from far: the Space sends numbered frames, video when this device can play it, and never more than a few ahead of what we said we got (browserd/feed.ts). This file reads
// them. Each is [kind][number, 4 bytes][bytes], kind 0 a picture, 1 a video key frame, 2 a video frame that builds on the one before. A frame that starts as a JPEG does is one of the old kind.
export type Picture = ImageBitmap | VideoFrame;
export interface Reader {
  /** Ask for numbered frames on a line that has just opened. */
  opened(): void;
  take(bytes: ArrayBuffer): void;
  close(): void;
}
export interface ReaderDeps {
  send(m: Record<string, unknown>): void;
  /** A picture to draw, newest last; the reader closes nothing, so the one who draws does. */
  draw(p: Picture): void;
  /** A frame that could not be read. */
  unreadable(): void;
}

const CODEC = "vp8";
const KEY = 1;
const DELTA = 2;

/** The size a VP8 key frame says it has, as "900x624", or "" when it does not say. */
export const keySize = (b: Uint8Array): string =>
  b.length >= 10 && b[3] === 0x9d && b[4] === 0x01 && b[5] === 0x2a ? `${(b[6]! | (b[7]! << 8)) & 0x3fff}x${(b[8]! | (b[9]! << 8)) & 0x3fff}` : "";

/** Whether this device can play the video. Asked once. */
let can: Promise<boolean> | null = null;
const canPlay = (): Promise<boolean> =>
  (can ??= typeof VideoDecoder === "function" ? VideoDecoder.isConfigSupported({ codec: CODEC }).then((r) => r.supported === true, () => false) : Promise.resolve(false));

export function createReader(d: ReaderDeps): Reader {
  let decoder: VideoDecoder | null = null;
  let video = true;
  let closed = false;
  let line = 0;
  /** A picture is read in its own time, so a late one must not be drawn over a newer frame. */
  let newest = 0;
  let time = 0;
  /** The size the decoder began with. */
  let shape = "";

  const stop = (): void => {
    if (decoder && decoder.state !== "closed") decoder.close();
    decoder = null;
  };
  const ask = (on: boolean): void => d.send({ t: "view", video: on, seq: 0 });
  /** The video broke: go on with pictures. */
  const giveUp = (): void => {
    stop();
    if (!video || closed) return;
    video = false;
    d.unreadable();
    ask(false);
  };
  const picture = async (bytes: Uint8Array<ArrayBuffer>, n: number): Promise<void> => {
    try {
      const at = line;
      const bmp = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      if (closed || at !== line || n < newest) return void bmp.close();
      newest = n;
      d.draw(bmp);
    } catch {
      d.unreadable();
    }
  };
  const play = (bytes: Uint8Array<ArrayBuffer>, key: boolean, n: number): void => {
    // a decoder can keep the size it began with (seen in WebKit): another size gets a new one, or the picture stays stretched and a press lands high
    if (key && decoder && keySize(bytes) !== shape) stop();
    if (!decoder) {
      if (!key) return;
      shape = keySize(bytes);
      decoder = new VideoDecoder({
        output: (f) => {
          if (closed) return f.close();
          d.draw(f);
        },
        error: giveUp,
      });
      decoder.configure({ codec: CODEC, optimizeForLatency: true });
    }
    newest = n;
    try {
      decoder.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp: (time += 1000), data: bytes }));
    } catch {
      giveUp();
    }
  };

  return {
    opened() {
      const at = ++line;
      newest = 0;
      stop();
      void canPlay().then((ok) => {
        if (!closed && at === line) ask(video && ok);
      });
    },
    take(buffer) {
      const head = new Uint8Array(buffer, 0, Math.min(5, buffer.byteLength));
      if (head[0] === 0xff) return void picture(new Uint8Array(buffer), newest);
      if (head.length < 5) return;
      const n = new DataView(buffer).getUint32(1);
      d.send({ t: "seen", n, seq: 0 });
      const body = new Uint8Array(buffer, 5);
      if (head[0] === KEY || head[0] === DELTA) play(body, head[0] === KEY, n);
      else void picture(body, n);
    },
    close() {
      closed = true;
      stop();
    },
  };
}
