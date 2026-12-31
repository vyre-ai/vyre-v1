// A colleague's access, opened from their line in Members: why they can or cannot open a project, extra access with an end date, and taking it back.
// The server decides; this puts its answers in plain words.
import { esc as E } from "./esc.ts";
import type { Dyn } from "./dyn.ts";

interface Project { projectId: string; title: string }
interface Grant { id: string; resource: { type: string; id: string }; level: string; source?: string; conditions: { expiresAt?: number } }
interface Decision { effect: "allow" | "deny" | "hold"; reason: string; steps: { ok: boolean; text: string }[] }

// the server own steps name grants by their id, so only its reason code is read
const NO: Record<string, string> = {
  no_grant: "It has not been shared with them.",
  expired: "Their access to it has ended.",
  role_lacks_permission: "Their role does not allow it.",
  above_clearance: "It is marked more private than they are cleared for.",
  suspended: "Their account is paused.",
  not_a_member: "They are not a member of this workspace.",
};
const because = (d: Decision): string => NO[d.reason] ?? "The server does not allow it.";
const owns = (d: Decision): boolean => d.steps.some((s) => s.ok && s.text.startsWith("owner of"));

const CAN: Record<string, string> = { view: "see it", use: "use it", edit: "change it", manage: "manage it" };
const A_THING: Record<string, string> = { space: "The whole workspace", project: "A project", folder: "A folder", file: "A file", record: "A record", record_type: "A kind of record", vault_item: "A Vault item", vault_folder: "A Vault folder", thread: "A chat", chat: "A chat", channel: "A channel", agent: "An agent" };
const DAY = 86_400_000;
const SPANS: [string, string, number][] = [["week", "for a week", 7], ["month", "for a month", 30], ["open", "with no end date", 0]];
const why = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? "").trim();

export function makeMemberWhy(c: Dyn) {
  const { ask, act, redraw, L, pw, btn, fmtAt, nonce, now } = c;
  let id = "", name = "", picked = "";
  let projects: Project[] | null = null, read = false;
  let answer: { see: Decision; change: Decision } | "reading" | "failed" | null = null;
  let grants: Grant[] | null = null, span = "week", taking = "", note = "", busy = false;

  function close(): void {
    id = ""; picked = ""; projects = null; read = false; answer = null;
    grants = null; span = "week"; taking = ""; note = "";
  }

  async function load(who: string): Promise<void> {
    const [list, given] = await Promise.all([ask("settings.check-projects"), ask("settings.grants", { subject: { kind: "person", id: who } })]);
    if (who !== id) return;
    projects = list?.projects ? (list.projects as Project[]) : null;
    // what somebody was given by hand carries no source; what a role, a project or ownership writes does, and is not taken back here
    grants = given?.grants ? (given.grants as Grant[]).filter((g) => !g.source) : null;
    read = true;
    redraw();
  }

  async function check(project: string): Promise<void> {
    const who = id;
    picked = project; answer = "reading"; redraw();
    const at = (level: "view" | "edit") => ask("settings.check", { principal: { kind: "person", id: who }, action: { level }, resource: { type: "project", id: project } });
    const [see, change] = await Promise.all([at("view"), at("edit")]);
    // a second pick, or another person, while this one was away
    if (who !== id || picked !== project) return;
    answer = see?.decision && change?.decision ? { see: see.decision as Decision, change: change.decision as Decision } : "failed";
    redraw();
  }

  async function run(failed: string, go: () => Promise<unknown>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    const who = id;
    try {
      const out = await go();
      if (who !== id) { busy = false; return; }
      // a press that has to be approved first comes back without the thing it would have made
      if (out === "waiting") note = "Sent for approval. Nothing has changed yet.";
      await load(who);
      if (picked && who === id) await check(picked);
    } catch (e) { if (who === id) note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    redraw();
  }

  const titleOf = (r: Grant["resource"]): string => (r.type === "project" && projects?.find((p) => p.projectId === r.id)?.title) || A_THING[r.type] || "Something else";

  function extra(): string {
    if (!read) return "";
    if (!grants) return L("Their extra access could not be read.");
    if (!grants.length) return L(`${E(name)} has no extra access beyond their role.`, "g");
    return L("Extra access given by hand:", "g") + grants.map((g) => {
      const until = g.conditions.expiresAt ? `until ${E(fmtAt(g.conditions.expiresAt))}` : "with no end date";
      const what = `${E(titleOf(g.resource))}: can ${CAN[g.level] ?? "open it"}, ${until}.`;
      if (taking !== g.id) return L(`${what} ${pw("Take it back", "tm-why-take", `data-id="${E(g.id)}"`, "q")}`);
      return L(what) + `<div class="vs-d">${L(`Take this back from ${E(name)}?`)}${L(`${btn("Take it back", "tm-why-takego", "", "pri")} ${pw("Keep it", "tm-why-takex", "", "q")}`)}</div>`;
    }).join("");
  }

  /** Under an answer that says no to something: give it, for a time picked here. */
  function give(see: Decision, change: Decision): string {
    if (change.effect !== "deny") return "";
    const spans = SPANS.map(([k, word]) => pw(word, "tm-why-span", `data-id="${k}" aria-pressed="${k === span}"`, k === span ? "" : "q")).join(" ");
    const gives = [see.effect === "deny" ? btn("Let them see it", "tm-why-give", `data-id="view"`) : "", btn("Let them change it", "tm-why-give", `data-id="edit"`)];
    return L("Give extra access", "g") + L(spans) + L(gives.filter(Boolean).join(" "));
  }

  function said(title: string): string {
    if (answer === "reading") return L("Checking.", "g");
    if (answer === "failed") return L("The check could not be made. Pick the project again.");
    if (!answer) return "";
    const { see, change } = answer, who = E(name), what = E(title);
    if (see.effect === "deny") return L(`<b>${who} cannot open ${what}.</b> ${because(see)}`) + give(see, change);
    const how = owns(see) ? "They own it." : "It is shared with them.";
    if (change.effect === "deny") return L(`<b>${who} can see ${what}, but not change it.</b> ${how} To change it: ${because(change).replace(/^./, (ch) => ch.toLowerCase())}`) + give(see, change);
    return L(`<b>${who} can see and change ${what}.</b> ${how}`);
  }

  /** What stands under the person line; nothing while somebody else is open. */
  function html(who: string): string {
    if (who !== id) return "";
    const list = !read ? L("Reading your projects.", "g") : !projects ? L("Your projects could not be read.")
      : !projects.length ? L("You are in no projects, so there is nothing to check yet.", "g")
      : L("Pick one of your projects.", "g") + L(projects.map((p) => pw(E(p.title), "tm-why-pick", `data-id="${E(p.projectId)}" aria-pressed="${p.projectId === picked}"`, p.projectId === picked ? "" : "q")).join(" "));
    return `<div class="vs-d vs-who">${list}${said(projects?.find((p) => p.projectId === picked)?.title ?? "")}${note ? L(E(note)) : ""}${extra()}${L(pw("Close", "tm-why-x", "", "q"))}</div>`;
  }

  function press(what: string, value: string, who: { id: string; name: string } | undefined): void {
    if (what === "open") {
      const again = value === id;
      close();
      if (!again && who) { id = who.id; name = who.name; void load(who.id); }
    } else if (what === "x") close();
    else if (what === "pick") { note = ""; void check(value); return; }
    else if (what === "span") span = value;
    else if (what === "take") taking = value;
    else if (what === "takex") taking = "";
    else if (what === "takego") {
      const grantId = taking;
      taking = "";
      void run("Not taken back.", async () => { const done = await act("settings.unshare", { grantId }); return done?.revoked === undefined ? "waiting" : "done"; });
    } else if (what === "give" && picked) {
      const days = SPANS.find(([k]) => k === span)![2], subject = { kind: "person", id }, project = picked;
      void run("Not given.", async () => {
        const made = await act("settings.share", { resource: { type: "project", id: project }, subject, level: value, ...(days ? { conditions: { expiresAt: now() + days * DAY } } : {}), idempotencyKey: nonce() });
        return made?.grant ? "done" : "waiting";
      });
    }
    redraw();
  }

  return { html, press, close };
}
