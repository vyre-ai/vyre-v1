// Where the button check starts and what it follows when it walks the 2.0 screens (dead-buttons.mjs --front): the app as a customer gets it, only /v2 addresses.
import { PLACES } from "../../apps/app/src/v2/front.ts";

/** The places of the shell: every place an old address leads to (front.ts), so a new one is walked without a change here. */
export const V2_PLACES = [...new Set(Object.values(PLACES))];

/** The name a screen is counted and reported under. Null for an old page, which this walk does not follow. */
export function v2PlaceOf(url) {
  const [root, first, second] = new URL(url).pathname.split("/").slice(1);
  if (root !== "v2") return null;
  if (!first) return "home";
  if (first === "w") return second || "home";
  return first === "c" ? "chat" : first === "p" ? "project" : first;
}

/** The first screens of the walk: every place, and one of each thing the seed made. */
export function v2Seeds(origin, made = {}) {
  const places = V2_PLACES.map((p) => (p ? `/v2/${p}` : "/v2"));
  if (made.chat) places.push(`/v2/c/${encodeURIComponent(made.chat)}`);
  if (made.project) places.push(`/v2/p/${encodeURIComponent(made.project)}`);
  return places.map((p) => `${origin}${p}`);
}

/** Why a walk that found nothing dead still proves nothing. It blocks a release, so it may not pass by not looking. */
export function unproven({ clicks, unvisited, loadErrors }) {
  const why = [];
  if (!clicks) why.push("nothing was pressed");
  if (unvisited) why.push(`${unvisited} states were not opened before the time ran out`);
  if (loadErrors.length) why.push(`screens that did not load: ${[...new Set(loadErrors.map((e) => e.screen))].join(", ")}`);
  return why;
}

/** True when a press took the person off 2.0 onto a page of the old screens, on this same server. */
export const isOld = (url, origin) => new URL(url).origin === origin && v2PlaceOf(url) === null;
