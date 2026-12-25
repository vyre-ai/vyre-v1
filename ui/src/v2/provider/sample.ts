// The sample provider: answers every query, action and stream from a surface's sample set, so a surface renders fully with nothing behind it (harness, tests, first slice).
import { createTestClock } from "../clock.ts";
import type { Clock } from "../clock.ts";
import type { StreamHandle, StreamHandlers } from "../surface.ts";
import type { CallEntry, DataProvider, GapEntry, SampleHelpers, SampleSet } from "./types.ts";
import { FRAME_TYPES } from "./frames.ts";
import { recordedTurn } from "./turns.ts";
import { fingerprint } from "./util.ts";
import { showSampleCast } from "../cast.ts";

interface Watcher {
  q: string;
  input: unknown;
  on: (v: unknown) => void;
  last: string;
}

/** A deep copy so a surface that edits what it was given never edits the sample itself. */
const copy = <T>(v: T): T => (v === undefined || typeof v === "function" ? v : structuredClone(v));

export function createSampleProvider(samples: SampleSet, clock: Clock = createTestClock()): DataProvider {
  showSampleCast();
  const log: CallEntry[] = [];
  const watchers = new Set<Watcher>();
  const h: SampleHelpers = { invalidate: () => void refresh(), now: () => clock.now() };

  const answer = async (name: string, input: unknown): Promise<unknown> => {
    if (!Object.prototype.hasOwnProperty.call(samples, name)) throw new Error(`no sample for ${name}`);
    const entry = samples[name];
    return copy(
      typeof entry === "function" ? await (entry as (i: unknown, h: SampleHelpers) => unknown)(input, h) : entry,
    );
  };

  async function refresh(): Promise<void> {
    for (const w of [...watchers]) {
      let v: unknown;
      try {
        v = await answer(w.q, w.input);
      } catch {
        // a name the sample cannot answer any more keeps what the surface already shows
        continue;
      }
      const s = fingerprint(v);
      if (watchers.has(w) && s !== w.last) {
        w.last = s;
        w.on(v);
      }
    }
  }

  return {
    async get(q, input) {
      log.push({ kind: "get", name: q, input, sample: true });
      return answer(q, input);
    },
    watch(q, input, on) {
      const w: Watcher = { q, input, on, last: "" };
      watchers.add(w);
      log.push({ kind: "get", name: q, input, sample: true });
      void answer(q, input).then(
        (v) => {
          if (!watchers.has(w)) return;
          w.last = fingerprint(v);
          on(v);
        },
        () => undefined,
      );
      return () => {
        watchers.delete(w);
      };
    },
    async act(a, input) {
      log.push({ kind: "act", name: a, input, sample: true });
      // an action with no sample answer is accepted and does nothing, so a click-through never dead-ends
      const out = Object.prototype.hasOwnProperty.call(samples, a) ? await answer(a, input) : { ok: true };
      await refresh();
      return out;
    },
    stream(name, input, on: StreamHandlers): StreamHandle {
      log.push({ kind: "stream", name, input, sample: true });
      // session.frames behaves as it does live: only the allowed kinds that were asked for, nothing else
      const asked = (input as { types?: unknown } | null | undefined)?.types;
      const want =
        name === "session.frames"
          ? new Set(
              Array.isArray(asked)
                ? asked.filter((t): t is string => typeof t === "string" && FRAME_TYPES.includes(t))
                : [],
            )
          : null;
      if (want && want.size === 0) {
        on.state("unavailable");
        return { send() {}, close() {} };
      }
      let open = true;
      const cancels: (() => void)[] = [];
      on.state("connecting");
      void (async () => {
        let frames: unknown[] = [];
        let every = 100;
        const key = `stream:${name}`;
        if (name === "session.turns" && !Object.prototype.hasOwnProperty.call(samples, key)) frames = recordedTurn();
        else if (Object.prototype.hasOwnProperty.call(samples, key)) {
          const got = await answer(key, input);
          if (Array.isArray(got)) frames = got;
          else if (got && typeof got === "object") {
            const g = got as { frames?: unknown[]; every?: number };
            frames = g.frames ?? [];
            every = g.every ?? every;
          }
        }
        if (want) frames = frames.filter((f) => want.has((f as { t?: string } | null)?.t ?? ""));
        if (!open) return;
        cancels.push(
          clock.later(0, () => {
            if (!open) return;
            on.state("open");
            frames.forEach((f, i) => {
              cancels.push(
                clock.later((i + 1) * every, () => {
                  if (open) on.frame(copy(f));
                }),
              );
            });
          }),
        );
      })();
      return {
        send(msg) {
          if (open) log.push({ kind: "send", name, input: msg, sample: true });
        },
        close() {
          if (!open) return;
          open = false;
          for (const c of cancels) c();
          on.state("closed");
        },
      };
    },
    gaps: (): GapEntry[] => [],
    calls: () => [...log],
    errors: () => [],
  };
}
