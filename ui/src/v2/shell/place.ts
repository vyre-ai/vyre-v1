// A place is where the person is, as a short stable string the host can put in the address: "" is Home, "p/<project>" a project, "p/<project>/t/<thread>" a thread of it,
// "c/<id>" a chat with a person or an agent, "w/<kind>" or "w/<kind>/<id>" a tool window,
// with "/at/<thing>" when one thing inside it is open (a post), and "/on/work" when an agent's page shows its work. Pure functions, so the rules are tested without a browser.
import type { Pane, Target } from "./stage.ts";

const enc = (s: string): string => encodeURIComponent(s);
const dec = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch (e) {
    return e instanceof URIError ? s : "";
  }
};

/** The place of the window in front, or "" when the wall shows. */
export function placeOf(p: Pane | null | undefined): string {
  if (!p) return "";
  const t = p.target;
  if (t.kind === "project" && t.id) return `p/${enc(t.id)}` + (t.view ? `/t/${enc(t.view)}` : "");
  if (t.kind === "chat" && t.id === "new") return ""; // shown while a first message finds its chat
  if (t.kind === "chat" && t.id) return `c/${enc(t.id)}`;
  return `w/${enc(t.kind)}` + (t.id ? `/${enc(t.id)}` : "") + (t.at ? `/at/${enc(t.at)}` : "") + (t.kind === "team" && (t.id || t.at) && t.view === "work" ? "/on/work" : "");
}

/** What a place opens, or null for Home (and for a string that is not a place). */
export function targetOf(place: string): Target | null {
  const s = place.replace(/^\/+|\/+$/g, "").split("/");
  if (s[0] === "p" && s[1]) return { kind: "project", id: dec(s[1]), ...(s[2] === "t" && s[3] ? { view: dec(s[3]) } : {}) };
  if (s[0] === "c" && s[1]) return { kind: "chat", id: dec(s[1]) };
  if (s[0] === "w" && s[1]) {
    const rest = s.slice(2);
    const work = s[1] === "team" && rest.length > 2 && rest.at(-2) === "on" && rest.at(-1) === "work";
    if (work) rest.splice(-2);
    // a post's short address (w/forum/pst_x) is the same place as the long one
    const at = rest.at(-2) === "at" ? rest.splice(-2)[1] : s[1] === "forum" && rest.at(-1)?.startsWith("pst_") ? rest.pop() : undefined;
    return { kind: dec(s[1]), ...(rest.length ? { id: dec(rest.join("/")) } : {}), ...(at ? { at: dec(at) } : {}), ...(work ? { view: "work" } : {}) };
  }
  return null;
}
