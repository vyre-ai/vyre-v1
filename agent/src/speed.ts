// How fast a model wrote one step, kept only when the step was really timed. What is too short or too small to time is left out, never worked out another way.
export interface SpeedReading {
  tokens: number;
  ms: number;
}

const MIN_MS = 500;
const MIN_TOKENS = 20;

export function timed(tokens: number, ms: number): SpeedReading | null {
  if (!Number.isFinite(tokens) || !Number.isFinite(ms) || tokens < MIN_TOKENS || ms < MIN_MS) return null;
  return { tokens: Math.trunc(tokens), ms: Math.round(ms) };
}

/** One model step over a key. A provider that counts thinking it never streamed leaves no way to know when that was written, so such a step has no speed. */
export function stepSpeed(s: { outputTokens: number; reasoningTokens?: number | undefined; sawThinking: boolean; ms: number }): SpeedReading | null {
  if ((s.reasoningTokens ?? 0) > 0 && !s.sawThinking) return null;
  return timed(s.outputTokens, s.ms);
}
