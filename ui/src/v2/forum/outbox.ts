// What is on its way and what did not get through. A post cannot be deleted, so the same words never go to the same place twice by accident:
// not while they are on their way, and not by an old Try again.
import type { Picked } from "./queries.ts";

/** A send that did not get through. It keeps its own words, files and request key. */
export type Lost = { text: string; files: Picked[]; key: string; where?: object | undefined };

export const sameFiles = (a: Picked[], b: Picked[]): boolean => a.length === b.length && a.every((x) => b.some((y) => y.name === x.name && y.data === x.data));

/** The id only has to differ from this person's other sends. getRandomValues is there on an address without https too. */
export const newKey = (): string => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** Vyre looked at it and said no, which is different from not being reached: the next one may still go through. */
export const refused = (e: unknown): boolean => /^(validation|permission|not_found)/.test((e as { code?: string } | null)?.code ?? "");

export function createOutbox() {
  const flying = new Set<Lost & { place: string }>();
  /** by place, oldest first */
  const failed = new Map<string, Lost[]>();
  /** the failed send that the box of a place was filled with: new words sent from that box take its place */
  const shown = new Map<string, string>();
  return {
    flying,
    failed,
    shown,
    /** A second send of the same words is the same post, unless it brings a file the first did not have. */
    onItsWay: (place: string, text: string, files: Picked[]): boolean =>
      [...flying].some((f) => f.place === place && f.text === text && files.every((x) => f.files.some((y) => y.name === x.name && y.data === x.data))),
    /** what failed at a place and is not being sent again right now */
    waitingAt: (place: string): Lost[] => (failed.get(place) ?? []).filter((r) => ![...flying].some((f) => f.key === r.key)),
  };
}
