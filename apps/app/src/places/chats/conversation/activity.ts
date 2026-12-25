// What a turn is doing, in a few words: from the host's step names and the provider's thinking, never invented. Pure, so the same words come out wherever a reply streams.
import type { ActivitySnapshot } from "../../../shell/session/turn-streams.ts";

import { stepLabel, stepWords, thinkingExcerpt } from "../../../../../../ui/src/stream/step-words.ts";
export { stepLabel, stepWords, thinkingExcerpt };

export interface ActivityLine {
  label: string;
  detail: string;
}

/** The one line: a step in progress wins, then what is being thought, else "Thinking". `elapsed` seconds are added by the caller once they matter. */
export function activityLine(s: ActivitySnapshot): ActivityLine {
  const running = s.steps.filter((x) => x.state === "live");
  // several tools running together (a step that asked for independent reads): one line that says how many, the calls named beside it
  if (running.length >= 2) {
    const reads = running.every((x) =>
      /(^|_)(list|get|search|read|query|find|history|count|counts|snapshot|status|view)(_|$)|^(read|glob|grep|websearch|webfetch|toolsearch)$/i.test(
        x.name.replace(/^mcp__[a-z0-9]+__/i, ""),
      ),
    );
    return {
      label: `${reads ? "Reading" : "Working on"} ${running.length} things`,
      detail: running.map((x) => stepLabel(x.name, x.detail)).join(" · "),
    };
  }
  const live = running[running.length - 1];
  if (live) return { label: stepLabel(live.name, live.detail), detail: "" };
  const t = thinkingExcerpt(s.thinking);
  return { label: "Thinking", detail: t };
}

export const elapsedWords = (secs: number): string =>
  secs < 3 ? "" : secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, "0")}s`;

/** The one calm word a live reply shows (the prototype's islb), true to what the turn is doing: Writing once words come, "Waiting for you" while it is held for a person (a question or approval is open for it), "Setting up" while Vyre prepares an engine, "Waiting" while it is parked on its computer, Working for any other running step however long, else Thinking. Never a step's name, never a count. */
export type CalmWord = "Thinking" | "Writing" | "Working" | "Waiting" | "Waiting for you" | "Setting up";
export function calmWord(s: ActivitySnapshot, writing: boolean, heldForYou = false): CalmWord {
  const live = s.steps.filter((x) => x.state === "live");
  // held for a person beats Writing: an agent that streamed some text and then asked its question is waiting, not writing
  if (heldForYou || live.some((x) => /^(askuserquestion|exitplanmode)$/i.test(x.name))) return "Waiting for you";
  if (writing) return "Writing";
  if (live.length > 0 && live.every((x) => x.name === "device_wait")) return "Waiting";
  if (live.some((x) => x.name === "engine_setup" || x.name === "sandbox_start")) return "Setting up";
  return live.length > 0 ? "Working" : "Thinking";
}

/** Whether the working agent is using its computer right now: a live step that runs a command, drives a browser or the screen. The island shows the computer glyph then (prototype p-crew). */
export function usesComputer(s: ActivitySnapshot): boolean {
  return s.steps.some(
    (x) =>
      x.state === "live" &&
      /^(bash|shell|terminal|computer|browser|screenshot|mcp__[a-z0-9_-]*(chrome|browser|computer))/i.test(x.name),
  );
}
