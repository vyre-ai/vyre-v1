// Plays an agent's voice in a huddle: the `haudio` frames of lib/speech.ts (16 kHz mono 16-bit, 100 ms each), scheduled back to back on the device's own audio clock, and stopped at once on `hcut`.
// No import and no browser global: the audio context is handed in, so the app, the guest page and a test run the same code.
// DECISION: a little lead (80 ms) before the first frame so the first words are not clipped, then each frame starts exactly where the last one ends. A cut stops every frame already scheduled and drops every
// frame of that request that is still on its way; the next `hstart` is a new request and plays.

export interface SourceLike {
  buffer: unknown;
  connect(to: unknown): void;
  start(at: number): void;
  stop(): void;
  onended: (() => void) | null;
}
export interface BufferLike {
  duration: number;
  getChannelData(channel: number): Float32Array;
}
export interface AudioContextLike {
  currentTime: number;
  destination: unknown;
  createBuffer(channels: number, length: number, sampleRate: number): BufferLike;
  createBufferSource(): SourceLike;
}
export interface VoiceFrame {
  t: string;
  requestId?: string;
  who?: string;
  seq?: number;
  pcm?: string;
  ms?: number;
}

export const VOICE_RATE = 16_000;
export const VOICE_LEAD_S = 0.08;

const decode = (b64: string): Int16Array => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer, 0, bytes.length >> 1);
};

export function createVoicePlayer(ctx: AudioContextLike, o: { onSpeaking?(who: string | null): void } = {}) {
  const playing = new Set<SourceLike>();
  let request: string | null = null;
  let cut = new Set<string>();
  let nextAt = 0;
  let who: string | null = null;

  const say = (w: string | null): void => {
    if (w !== who) {
      who = w;
      o.onSpeaking?.(w);
    }
  };
  return {
    /** One frame from the live socket: hstart, haudio, hend or hcut. Anything else is not for the player and is ignored. */
    frame(f: VoiceFrame): void {
      if (f.t === "hstart" && typeof f.requestId === "string") {
        request = f.requestId;
        cut.delete(f.requestId);
        nextAt = 0;
        say(f.who ?? null);
      } else if (f.t === "haudio" && typeof f.pcm === "string") {
        if (f.requestId !== undefined && (cut.has(f.requestId) || f.requestId !== request)) return;
        const s16 = decode(f.pcm);
        if (s16.length === 0) return;
        const buf = ctx.createBuffer(1, s16.length, VOICE_RATE);
        const out = buf.getChannelData(0);
        for (let i = 0; i < s16.length; i++) out[i] = s16[i]! / 32768;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        const at = Math.max(nextAt, ctx.currentTime + VOICE_LEAD_S);
        src.onended = () => {
          playing.delete(src);
          if (playing.size === 0 && request === null) say(null);
        };
        playing.add(src);
        src.start(at);
        nextAt = at + buf.duration;
      } else if (f.t === "hend") {
        request = null;
        if (playing.size === 0) say(null);
      } else if (f.t === "hcut") {
        if (request !== null) cut.add(request);
        for (const s of [...playing]) {
          s.onended = null;
          s.stop();
        }
        playing.clear();
        request = null;
        nextAt = 0;
        say(null);
      }
    },
    /** How many frames are scheduled and not yet played out. */
    queued: (): number => playing.size,
    /** Seconds of audio still to come, measured on the device's clock. */
    remaining: (): number => Math.max(0, nextAt - ctx.currentTime),
    speaker: (): string | null => who,
  };
}
