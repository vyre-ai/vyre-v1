// Access reviews: start one, keep or remove each grant, and close it.
import { esc as E } from "./esc.ts";
import { kindWord, type Review, type ReviewLine } from "./access-check-data.ts";
import type { Shared } from "./access-check-pick.ts";
import type { Part } from "./own-parts.ts";

const SCOPES = [["all", "everything"], ...["folder", "project", "record", "channel", "vault_item"].map((k) => [k, `${kindWord(k)}s`] as const)] as const;
const LEVEL: Record<string, string> = { view: "see", use: "use", edit: "edit", manage: "manage" };
const PAGE = 30;

export function makeReviews(c: Part, shared: Shared) {
  const { ask, redraw, nonce, fmtAt, L, pw, btn } = c;
  let rows: Review[] | null = null, scope = "all", open = "", lines: ReviewLine[] | null = null, shown = PAGE, sure = "", failed = false;

  async function load(): Promise<void> {
    rows = (await ask("chk.reviews").catch(() => null)) ?? null;
    if (rows && open) await read();
    redraw();
  }

  async function read(): Promise<void> {
    const mine = open;
    const got = await ask("chk.review", { reviewId: mine }).catch(() => null);
    if (mine !== open) return;
    lines = (got?.lines as ReviewLine[] | undefined) ?? null;
    failed = !lines;
    redraw();
  }

  function show(id: string): void {
    open = open === id ? "" : id;
    lines = null; shown = PAGE; sure = ""; failed = false; shared.s.note = "";
    redraw();
    if (open) void read();
  }

  const decide = (grantId: string, decision: "keep" | "remove"): Promise<void> => shared.run("Nothing was changed.", "chk.decide", { reviewId: open, grantId, decision }, load);

  function line(l: ReviewLine, live: boolean): string {
    const who = l.who || "Someone you cannot see";
    const thing = l.thing ? `${l.kind ? `the ${l.kind} ` : ""}${l.thing}` : `a ${l.kind} you cannot open`;
    let h = L(`${E(who)} can ${E(LEVEL[l.level] ?? l.level)} ${E(thing)}.`);
    const facts = [l.lastUsedAt ? `Last used ${fmtAt(l.lastUsedAt)}` : "No use recorded", l.endsAt ? `ends ${fmtAt(l.endsAt)}` : "no end date", l.decision === "keep" ? "kept" : l.decision === "remove" ? "removed" : "not decided"];
    h += L(E(`${facts.join(", ")}.`), "g");
    if (!live || l.decision === "remove") return h;
    if (sure === l.id) return h + L(`This access ends now. ${btn("Remove access", "chk-rv-remove", `data-id="${E(l.id)}"`, "pri")} ${pw("Cancel", "chk-rv-drop", "", "q")}`);
    // nobody can say yes to what they cannot name
    const keep = l.who && l.thing && l.decision !== "keep" ? `${pw("Keep", "chk-rv-keep", `data-id="${E(l.id)}"`)} ` : "";
    return h + L(`${keep}${pw("Remove", "chk-rv-drop", `data-id="${E(l.id)}"`, "q")}`);
  }

  function detail(r: Review): string {
    if (!lines) return L(failed ? "That review could not be read." : "Opening the review.", "g");
    let h = lines.slice(0, shown).map((l) => line(l, r.open)).join("");
    if (lines.length > shown) h += L(pw("Show more", "chk-rv-rest"));
    if (r.open && sure !== "close") h += L(pw("Close review", "chk-rv-drop", 'data-id="close"', "q"));
    else if (r.open) {
      const left = lines.filter((l) => !l.decision).length;
      h += L(`${left} not decided. That access stays as it is. ${btn("Close it", "chk-rv-close", "", "pri")} ${pw("Cancel", "chk-rv-drop", "", "q")}`);
    }
    return `<div class="vs-d">${h}</div>`;
  }

  function html(): string {
    if (!rows) return "";
    let h = '<p class="vs-sub">Access reviews</p>';
    h += L(`Look over: ${shared.choices("chk-rv-scope", SCOPES, scope)}. ${btn("Start review", "chk-rv-start")}`);
    if (!rows.length) return h + L("No reviews yet.", "g");
    return h + rows.map((r) => L(`${pw(E(`Review from ${fmtAt(r.openedAt)}`), "chk-rv-open", `data-id="${E(r.id)}" aria-expanded="${open === r.id}"`, "q")} ${r.decided} of ${r.items} decided, ${r.open ? "open" : "closed"}.`) + (open === r.id ? detail(r) : "")).join("");
  }

  return {
    load,
    html,
    readable: () => rows !== null,
    press(name: string, id: string): boolean {
      if (name === "rv-scope") { scope = id; redraw(); }
      else if (name === "rv-start") void shared.run("No review was started.", "chk.start", { ...(scope === "all" ? {} : { scope: [scope] }), idempotencyKey: nonce() }, load);
      else if (name === "rv-open") show(id);
      else if (name === "rv-rest") { shown += PAGE; redraw(); }
      else if (name === "rv-keep") void decide(id, "keep");
      else if (name === "rv-drop") { sure = id; redraw(); }
      else if (name === "rv-remove") { sure = ""; void decide(id, "remove"); }
      else if (name === "rv-close") { sure = ""; void shared.run("The review is still open.", "chk.close", { reviewId: open }, load); }
      else return false;
      return true;
    },
  };
}
