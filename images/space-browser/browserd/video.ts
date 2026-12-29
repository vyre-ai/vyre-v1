// The picture as video: one viewer's JPEG frames go into ffmpeg, VP8 frames come out, about a twelfth of the size. ffmpeg takes them as a multipart stream with a length on each part, so it
// never waits for the next picture to know that the last one ended. One picture in, one frame out.
import { spawn } from "node:child_process";

export type Chunk = { key: boolean; data: Buffer };
export interface Encoder {
  push(jpeg: Buffer): void;
  close(): void;
}
/** Start an encoder for pictures of one size. `onFail` is told once, when it cannot start or ends by itself. */
export type StartEncoder = (size: Size, onChunk: (c: Chunk) => void, onFail: () => void) => Encoder;
export type Size = { width: number; height: number };

/** The size a JPEG says it has, or null when it does not say. */
export function jpegSize(b: Buffer): Size | null {
  let at = 2;
  while (at + 9 <= b.length && b[at] === 0xff) {
    const marker = b[at + 1]!;
    // a start of frame: C0 to CF without the three that are not (C4 tables, C8, CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { height: b.readUInt16BE(at + 5), width: b.readUInt16BE(at + 7) };
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

/** IVF, the plainest container: 32 bytes once, then 12 bytes (the frame's length first) before each frame. */
export function ivfReader(onChunk: (c: Chunk) => void): (piece: Buffer) => void {
  let buf: Buffer = Buffer.alloc(0);
  let header = false;
  return (piece) => {
    buf = buf.length === 0 ? piece : Buffer.concat([buf, piece]);
    if (!header) {
      if (buf.length < 32) return;
      buf = buf.subarray(32);
      header = true;
    }
    while (buf.length >= 12) {
      const size = buf.readUInt32LE(0);
      if (buf.length < 12 + size) return;
      const data = Buffer.from(buf.subarray(12, 12 + size));
      buf = buf.subarray(12 + size);
      // the lowest bit of a VP8 frame's first byte is 0 for a key frame
      if (data.length > 0) onChunk({ key: (data[0]! & 1) === 0, data });
    }
  };
}

export const FFMPEG_ARGS = [
  "-hide_banner", "-loglevel", "error", "-nostdin",
  "-fflags", "nobuffer", "-probesize", "32", "-analyzeduration", "0",
  "-f", "mpjpeg", "-i", "pipe:0",
  "-an", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
  "-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-lag-in-frames", "0", "-auto-alt-ref", "0",
  "-b:v", "1500k", "-qmax", "45", "-g", "600", "-threads", "2",
  "-fps_mode", "passthrough", "-flush_packets", "1", "-f", "ivf", "pipe:1",
];

export const ffmpegEncoder: StartEncoder = (_size, onChunk, onFail) => {
  let over = false;
  const fail = (): void => {
    if (over) return;
    over = true;
    onFail();
  };
  // -nostdin only stops ffmpeg reading keys; the pictures still come on pipe:0
  const p = spawn("ffmpeg", FFMPEG_ARGS, { stdio: ["pipe", "pipe", "ignore"] });
  p.on("error", fail);
  p.on("exit", fail);
  p.stdin!.on("error", fail);
  p.stdout!.on("data", ivfReader(onChunk));
  return {
    push(jpeg) {
      if (over) return;
      p.stdin!.write(`--ffmpeg\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`);
      p.stdin!.write(jpeg);
      p.stdin!.write("\r\n");
    },
    close() {
      over = true;
      p.kill("SIGKILL");
    },
  };
};
