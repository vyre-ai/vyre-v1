// What an agent says aloud in a huddle: the words cut into sentences, the voice an agent keeps, and the audio cut into the frames the sockets carry. Pure: no network, no clock, no key.
// The provider call itself is TalkProvider.speech in lib/talk.ts; the host seam runs it.
// DECISION: raw 16 kHz mono signed 16-bit little-endian audio (ElevenLabs `pcm_16000`), the same form Talk's microphone sends up. Every webview can play it with the Web Audio API and nothing needs a codec.
// DECISION: a sentence at a time (DESIGN-huddle.md, 6.2): the first audio starts after one short request, and a person who talks over the agent costs only the sentences not yet asked for.

export const SPEECH_SAMPLE_RATE = 16_000;
export const SPEECH_BYTES_PER_SECOND = SPEECH_SAMPLE_RATE * 2;
/** One socket frame of audio: 100 ms, 3,200 bytes, 4,268 characters once base64. */
export const SPEECH_FRAME_BYTES = SPEECH_BYTES_PER_SECOND / 10;
/** The most one `huddles.say` speaks: an agent's spoken turn is at most two sentences or about 35 words (DESIGN-huddle.md, 4), so this is generous, and a long answer goes on the screen. */
export const SPEECH_MAX_CHARS = 600;
/** One request to the provider asks for at most this much: a longer sentence is cut at a comma or a space. */
export const SPEECH_MAX_SENTENCE = 240;

/** Premade voices every ElevenLabs account lists, in an order that keeps neighbours distinct by pitch. An agent keeps one for good (it is picked from its id). */
export const SPEECH_VOICES: readonly { id: string; name: string }[] = [
  { id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel" },
  { id: "pNInz6obpgDQGcFmaJgB", name: "Adam" },
  { id: "EXAVITQu4vr4xnSDxMaL", name: "Bella" },
  { id: "TxGEqnHWrfWFTfGW9XjX", name: "Josh" },
  { id: "MF3mGyEYCl7XYWbV9V6O", name: "Elli" },
  { id: "ErXwobaYiN019PkySvjV", name: "Antoni" },
];

/** The voice an agent keeps when nothing is known about the others: picked from its id. */
export function voiceFor(agentId: string): string {
  let h = 2166136261;
  for (let i = 0; i < agentId.length; i++) h = Math.imul(h ^ agentId.charCodeAt(i), 16777619) >>> 0;
  return SPEECH_VOICES[h % SPEECH_VOICES.length]!.id;
}

export const isSpeechVoice = (id: string): boolean => SPEECH_VOICES.some((v) => v.id === id);

/** Everyone's voice. A chosen one is kept. The others take, oldest agent first, a voice nobody has (their own pick if it is free), so no two share one until all are taken. */
export function voicesFor(agents: ReadonlyArray<{ id: string; voice?: string | undefined }>): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of agents) if (a.voice !== undefined && isSpeechVoice(a.voice)) out.set(a.id, a.voice);
  const used = new Set(out.values());
  for (const a of [...agents].sort((x, y) => (x.id < y.id ? -1 : 1))) {
    if (out.has(a.id)) continue;
    const own = voiceFor(a.id);
    const v = used.has(own) ? (SPEECH_VOICES.find((s) => !used.has(s.id))?.id ?? own) : own;
    out.set(a.id, v);
    used.add(v);
  }
  return out;
}

/** What is read aloud: no markdown, no links, no symbols read out as words. Numbers and names stay as written. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[*_#>~|]+/g, " ")
    .replace(/^\s*[-+]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The sentences of a line, each short enough for one request. A sentence ends at . ! ? or a newline; a longer one is cut at the last comma or space before the limit. Nothing is dropped. */
export function sentences(text: string, max: number = SPEECH_MAX_SENTENCE): string[] {
  const out: string[] = [];
  const clean = speakable(text);
  if (clean === "") return out;
  for (const raw of clean.split(/(?<=[.!?])\s+/)) {
    let s = raw.trim();
    while (s.length > max) {
      const head = s.slice(0, max);
      const cut = Math.max(head.lastIndexOf(", "), head.lastIndexOf("; "), head.lastIndexOf(" "));
      const at = cut > max / 2 ? cut + 1 : max;
      out.push(s.slice(0, at).trim());
      s = s.slice(at).trim();
    }
    if (s !== "") out.push(s);
  }
  return out;
}

/** The part of a written reply that is read aloud: whole sentences from the start, at most three and at most one turn long. The rest stays on the screen. */
export function headline(text: string): string {
  let out = "";
  for (const s of sentences(text).slice(0, 3)) {
    const next = out === "" ? s : `${out} ${s}`;
    if (next.length > SPEECH_MAX_CHARS) break;
    out = next;
  }
  return out;
}

/** How long a run of audio plays, in milliseconds. */
export const pcmMs = (bytes: number): number => Math.round((bytes / SPEECH_BYTES_PER_SECOND) * 1000);

/** The audio cut into 100 ms frames (the last one may be shorter, and is always whole samples). */
export function frames(pcm: Uint8Array, size: number = SPEECH_FRAME_BYTES): Uint8Array[] {
  const out: Uint8Array[] = [];
  const step = size - (size % 2);
  for (let i = 0; i < pcm.length; i += step) out.push(pcm.subarray(i, Math.min(pcm.length, i + step)));
  return out;
}

export function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
