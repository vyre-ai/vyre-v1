// Compute Manager: what matters now, the computers with their agents, then what runs, how busy each was, or how full each is.
import type { Surface, SurfaceCtx } from "../surface.ts";
import { esc } from "../esc.ts";
import { cardHtml, isOld, isFolded, nameOf, peopleHtml, storeHtml } from "./cards.ts";
import { chartActs, chartHtml, NAMES_BESIDE, csvOf, usageHtml } from "./chart.ts";
import type { Alert, Machine, One, Range, Who } from "./queries.ts";
import { mountInternet } from "./internet.ts";
import { nowHtml } from "./rows.ts";

export type { Queries } from "./queries.ts";

const WHEN: [Range | "", string][] = [["", "Now"], ["24h", "24 hours"], ["7d", "7 days"], ["30d", "30 days"]];
const AGAIN = 30_000; // the computers report this often
const LIMIT = 60_000; // after this a computer counts as unreadable and may be asked again

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  let ctx = first,
    alive = true,
    reading = 0;
  let stop: () => void = () => {};
  let state: "loading" | "failed" | "ready" = "loading";
  let why = "";
  let machines: Machine[] = [];
  let alerts: Alert[] | null = null;
  const ones = new Map<string, One>(); // what each computer last said
  const missed = new Set<string>(); // asked, and it could not be read
  const asking = new Set<string>();
  const stopping = new Set<string>();
  let refused = "";
  let who: Who[] = [];
  let range: Range | "" = "";
  let tab: "work" | "storage" | "people" = "work";
  let chosen: string | null = null;
  let unfolded = false;
  let asked: string | null = null; // the computer whose removal waits for a second press
  let removing = false;
  let naming: string | null = null; // the computer whose name is being typed
  let saving = false;
  let unsaved = "";

  el.innerHTML = `<section class="cm"><div class="cm-top"><div class="cm-say" aria-live="polite"></div></div><div class="cm-pcs" role="group" aria-label="Computers"></div><div class="cm-name"></div><div class="cm-row"><div class="cm-tabs" role="group" aria-label="What to show"></div><div class="cm-bar" role="group" aria-label="Which time to show"></div></div><div class="cm-panel"></div><div class="cm-fold"></div><div class="cm-net" hidden></div><div class="cm-end"></div></section>`;
  const $ = (q: string): HTMLElement => el.querySelector<HTMLElement>(q)!;

  /** Writes only when something changed, and gives the focus back to the same control. */
  const put = (into: HTMLElement, html: string): boolean => {
    if (into.dataset["h"] === html) return false;
    const held = into.querySelector<HTMLElement>(":focus")?.dataset["k"];
    into.dataset["h"] = html;
    into.innerHTML = html; // standard-ok: every value in it goes through esc()
    if (held) into.querySelector<HTMLElement>(`[data-k="${CSS.escape(held)}"]`)?.focus();
    return true;
  };

  const current = (): Machine[] => machines.filter((m) => !isOld(m, ctx.now()));
  const shownNow = (): Machine[] => current().filter((m) => !chosen || m.machineId === chosen);

  function sentence(): void {
    const a = alerts?.find((x) => !chosen || x.machineId === chosen);
    const away = shownNow().filter((m) => !m.online && (chosen || !isFolded(m, ctx.now())));
    const say =
      state !== "ready" || !machines.length ? ""
      : a ? `<h1 title="${esc([a.detail, a.next].filter(Boolean).join(" "))}">${esc(a.title)}</h1>`
      : away.length ? `<h1>${esc(away.length === 1 ? `${nameOf(away[0]!)} is not connected.` : `${away.length} computers are not connected.`)}</h1>`
      : alerts ? `<h1 class="quiet">All good.</h1>` : "";
    put($(".cm-say"), say);
  }

  // one plus, for whoever may add one: Settings holds the steps
  const plus = (): string => (state === "ready" && (ctx.may?.("console.access") ?? true) ? `<button class="cm-add" data-k="add" title="Add a computer" aria-label="Add a computer">+</button>` : "");

  function computers(): void {
    const card = (m: Machine): string => cardHtml(m, { one: ones.get(m.machineId), who, alerts: alerts ?? [] }, chosen);
    const folded = machines.filter((m) => isFolded(m, ctx.now()));
    put($(".cm-pcs"), [...machines.filter((m) => !isFolded(m, ctx.now())), ...(unfolded ? folded : [])].map(card).join("") + plus());
    // while one of them is picked, it says so itself: the line would say it a second time
    put($(".cm-fold"), folded.length && !folded.some((m) => m.machineId === chosen) ? `<button class="cm-off" data-k="fold" aria-expanded="${unfolded}">${unfolded ? "Hide" : "Show"} ${folded.length === 1 ? "the computer that is" : `${folded.length} computers that are`} not connected <span aria-hidden="true">${unfolded ? "⌄" : "›"}</span></button>` : "");
  }

  /** Under the chosen computer: Rename, or the box to type its new name in. It stands apart from the parts that are redrawn as reports arrive, so typing is not lost. */
  function nameRow(): void {
    const m = machines.find((x) => x.machineId === chosen);
    const at = $(".cm-name");
    if (!m?.renamable) return void put(at, "");
    if (naming !== m.machineId) {
      const off = saving ? " disabled" : "";
      const n = m.limits?.maxTurns;
      const atOnce = n === undefined ? "" : `<span class="cm-once"><span>Chats at the same time</span><button class="cm-again" data-k="fewer" aria-label="Fewer chats at the same time"${off || (n <= 1 ? " disabled" : "")}>−</button><b>${n}</b><button class="cm-again" data-k="more" aria-label="More chats at the same time"${off || (n >= 64 ? " disabled" : "")}>+</button></span>`;
      // not on a computer that is not connected: it gets no work now, so pressing it would change nothing a person can see
      const drain = m.online ? `<button class="cm-again" data-k="drain"${off}>${m.draining ? "Take new work again" : "Stop new work"}</button>` : "";
      const held = !m.online ? (m.draining ? `<p class="cm-note">When ${esc(nameOf(m))} connects again, it takes no new work. You can change that then.</p>` : "")
        : m.draining ? `<p class="cm-note">${esc(nameOf(m))} takes no new work. What is running finishes.</p>` : "";
      const no = unsaved ? `<p class="cm-refused" role="alert">${esc(unsaved)}</p>` : "";
      return void put(at, `<div class="cm-set"><button class="cm-again" data-k="rename">Rename</button>${drain}${atOnce}</div>${held}${no}`);
    }
    put(at, `<form class="cm-form"><input data-k="name" name="name" maxlength="40" aria-label="Name of this computer" value="${esc(nameOf(m))}" autocomplete="off"><button class="cm-again cm-save" data-k="save"${saving ? " disabled" : ""}>Save</button><button type="button" class="cm-again cm-quit" data-k="quit">Cancel</button></form>${unsaved ? `<p class="cm-refused" role="alert">${esc(unsaved)}</p>` : ""}`);
  }

  async function rename(typed: string): Promise<void> {
    const id = naming;
    const nickname = typed.trim();
    if (!id || saving) return;
    saving = true;
    unsaved = "";
    draw();
    try {
      await ctx.data.act("compute.rename", { machineId: id, nickname });
      naming = null;
    } catch (e) {
      unsaved = (e as { sentence?: string }).sentence ?? "The name could not be saved.";
    }
    saving = false;
    if (alive) void load();
  }

  async function set(change: { drain?: boolean; maxTurns?: number }): Promise<void> {
    const id = chosen;
    if (!id || saving) return;
    saving = true;
    unsaved = "";
    draw();
    try {
      await ctx.data.act("compute.set", { machineId: id, ...change });
    } catch (e) {
      unsaved = (e as { sentence?: string }).sentence ?? "It could not be changed.";
    }
    saving = false;
    if (alive) void load();
  }

  function bar(): void {
    // only where an admin looks at other people's computers
    const tabs: [typeof tab, string][] = [["work", "Work"], ["storage", "Storage"]];
    if (machines.some((m) => m.restricted)) tabs.push(["people", "People"]);
    else if (tab === "people") tab = "work";
    put($(".cm-tabs"), tabs.map(([k, n]) => `<button data-tab="${k}" data-k="tab:${k}" aria-pressed="${tab === k}">${n}</button>`).join(""));
    // how full a computer is has only a now
    put($(".cm-bar"), tab !== "work" ? "" : WHEN.map(([k, n]) => `<button data-when="${k}" data-k="when:${k}" aria-pressed="${range === k}">${n}</button>`).join(""));
  }

  const said = (line: string): string => `<p class="cm-note">${esc(line)}</p>`;
  function unreadNote(shown: Machine[]): string {
    const not = shown.filter((m) => missed.has(m.machineId));
    const soon = shown.filter((m) => !ones.has(m.machineId) && !missed.has(m.machineId));
    return (not.length ? said(`Could not read what runs on ${not.map(nameOf).join(", ")}.`) : "") + (soon.length ? said(`Looking at what runs on ${soon.map(nameOf).join(", ")}.`) : "");
  }
  // only its owner sees how busy a member's own computer is
  function ownerNote(shown: Machine[]): string {
    const theirs = shown.filter((m) => m.restricted);
    return theirs.length ? said(`Only the owner sees how busy ${theirs.map(nameOf).join(", ")} ${theirs.length === 1 ? "is" : "are"}.`) : "";
  }

  function now(shown: Machine[]): string {
    const rows = shown.flatMap((m) => (ones.get(m.machineId)?.work ?? []).map((w) => ({ m, w })));
    const note = unreadNote(shown);
    const one = chosen ? shown[0] : undefined;
    const quiet = note ? "" : `<p class="cm-empty">${one ? `Nothing is running on ${esc(nameOf(one))}.` : "Nothing is running."}</p>`;
    return (refused ? `<p class="cm-refused" role="alert">${esc(refused)}</p>` : "") + nowHtml(rows, who, stopping, quiet) + note;
  }

  /** Offered under the chosen computer while it is not connected. */
  function removal(): string {
    const m = machines.find((x) => x.machineId === chosen);
    if (!m || m.online || !m.removable) return "";
    const no = refused ? `<p class="cm-refused" role="alert">${esc(refused)}</p>` : "";
    if (asked !== m.machineId) return `${no}<button class="cm-again" data-k="remove">Remove this computer</button>`;
    return `<p class="cm-note">${esc(nameOf(m))} will be signed out, and its copy of your Vyre data erased when it next connects. Work it has not sent yet is lost.</p><button class="cm-again cm-yes" data-k="yes"${removing ? " disabled" : ""}>Remove</button> <button class="cm-again cm-keep" data-k="keep">Keep</button>`;
  }

  async function remove(): Promise<void> {
    const m = machines.find((x) => x.machineId === chosen);
    if (!m || removing) return;
    removing = true;
    refused = "";
    draw();
    try {
      for (const id of m.signIns ?? [m.machineId]) await ctx.data.act("compute.remove", { deviceId: id.slice("device:".length) });
      [chosen, asked] = [null, null];
    } catch (e) {
      refused = (e as { sentence?: string }).sentence ?? "It could not be removed.";
    }
    removing = false;
    if (alive) void load();
  }

  function panel(): void {
    const at = $(".cm-panel");
    if (state === "loading") return void put(at, `<p class="cm-empty">Looking at your computers.</p>`);
    if (state === "failed") return void put(at, `<p class="cm-empty">${esc(why)}</p><button class="cm-again" data-k="again">Try again</button>`);
    if (!machines.length) return void put(at, `<p class="cm-empty">You have no computers here.</p>`);
    const shown = shownNow();
    if (tab === "people") return void put(at, peopleHtml(machines.filter((m) => !chosen || m.machineId === chosen), who));
    if (tab === "storage") {
      const shownAll = machines.filter((m) => (!chosen || m.machineId === chosen) && (chosen || unfolded || !isFolded(m, ctx.now())));
      put(at, shownAll.map((m) => storeHtml(m, { one: ones.get(m.machineId), who, alerts: alerts ?? [] })).join(""));
      // set here and not in the markup: the page's rules refuse a style written into it
      for (const meter of Array.from(el.querySelectorAll<HTMLElement>(".cm-meter i"))) (meter.firstElementChild as HTMLElement).style.width = `${meter.dataset["pct"]}%`;
      return;
    }
    if (!range) return void put(at, now(shown));
    // a computer only its owner may see gets no line rather than a wrong one
    const lines = current().filter((m) => !m.restricted && ones.has(m.machineId)).map((m) => ({ machine: m, name: nameOf(m), points: ones.get(m.machineId)!.series[range as Range], used: ones.get(m.machineId)!.used }));
    const note = unreadNote(shown) + ownerNote(shown);
    const any = lines.some((l) => (!chosen || l.machine.machineId === chosen) && l.points.some((p) => p.cpuPct !== undefined));
    const picked = lines.filter((l) => !chosen || l.machine.machineId === chosen);
    const html = any ? `<div class="cm-chart${lines.length > NAMES_BESIDE ? " many" : ""}">${chartHtml(lines, range, chosen)}</div>${note}${usageHtml(picked, range, who)}` : note || `<p class="cm-empty">No reports in this time yet.</p>`;
    if (put(at, html) && any) chartActs(at, lines, range, chosen);
  }

  /* asked for the internet address (the link in Settings): choose the server, whose page holds it, once the computers are read */
  let toInternet = ctx.view === "internet";

  /** What is last on the page: the internet address on the Space's server, and removing a computer that is not connected. */
  function foot(): void {
    ($(".cm-net") as HTMLElement).hidden = machines.find((m) => m.machineId === chosen)?.kind !== "space";
    put($(".cm-end"), removal());
  }

  /** Each computer is asked by itself, so a slow one holds back nothing but its own part. One still being asked is not asked again, until LIMIT. */
  function readOne(id: string): void {
    if (asking.has(id)) return;
    asking.add(id);
    let waiting = true;
    const done = (got: One | null): void => {
      if (!waiting) return;
      waiting = false;
      giveUp();
      asking.delete(id);
      if (!alive) return;
      if (got) (ones.set(id, got), missed.delete(id));
      else (ones.delete(id), missed.add(id));
      draw();
    };
    const giveUp = ctx.later(LIMIT, () => done(null));
    void (ctx.data.get("compute.one", { machineId: id }) as Promise<One | null>).catch(() => null).then(done);
  }

  async function stopAnswer(threadId: string, agentId: string): Promise<void> {
    if (stopping.has(threadId)) return;
    stopping.add(threadId);
    refused = "";
    draw();
    try {
      await ctx.data.act("compute.stop", { threadId, agentId });
    } catch (e) {
      refused = (e as { sentence?: string; message?: string }).sentence ?? "It could not be stopped. Try again from the chat.";
    }
    stopping.delete(threadId);
    if (!alive) return;
    void load();
  }

  function draw(): void {
    const server = toInternet ? machines.find((x) => x.kind === "space") : undefined;
    if (server) [chosen, toInternet] = [server.machineId, false];
    if (!alive) return;
    el.classList.add("v2-computers");
    el.classList.toggle("dark", ctx.theme === "dark");
    if (chosen && !machines.some((m) => m.machineId === chosen)) chosen = null;
    sentence();
    computers();
    nameRow();
    bar();
    panel();
    foot();
  }

  el.onclick = (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button");
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (b.classList.contains("cm-pc")) [chosen, asked, refused, naming, unsaved] = [chosen === d["pc"] ? null : d["pc"]!, null, "", null, ""];
    else if (b.classList.contains("cm-save")) return; // the form sends it
    else if (b.classList.contains("cm-quit")) [naming, unsaved] = [null, ""];
    else if (d["k"] === "rename") {
      naming = chosen;
      draw();
      const input = el.querySelector<HTMLInputElement>(".cm-form input");
      input?.focus();
      return input?.select();
    }
    else if (d["k"] === "add") return void ctx.onOpen({ kind: "settings", view: "add-computer" });
    else if (d["k"] === "csv" && range) {
      const lines = current().filter((m) => !m.restricted && ones.has(m.machineId) && (!chosen || m.machineId === chosen)).map((m) => ({ name: nameOf(m), points: ones.get(m.machineId)!.series[range as Range] }));
      const url = URL.createObjectURL(new Blob([csvOf(lines)], { type: "text/csv" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `computers-${range}.csv` });
      a.click();
      return URL.revokeObjectURL(url);
    }
    else if (d["k"] === "drain" || d["k"] === "fewer" || d["k"] === "more") {
      const m = machines.find((x) => x.machineId === chosen);
      if (!m) return;
      return void set(d["k"] === "drain" ? { drain: !m.draining } : { maxTurns: (m.limits?.maxTurns ?? 1) + (d["k"] === "more" ? 1 : -1) });
    }
    else if (b.classList.contains("cm-yes")) return void remove();
    else if (b.classList.contains("cm-keep")) asked = null;
    else if (d["k"] === "remove") asked = chosen;
    else if (d["tab"] !== undefined) tab = d["tab"] as "work" | "storage" | "people";
    else if (d["when"] !== undefined) range = d["when"] as Range | "";
    else if (b.classList.contains("cm-off")) unfolded = !unfolded;
    else if (b.classList.contains("cm-again")) return void load();
    else if (b.classList.contains("cm-go")) return ctx.onOpen({ kind: "chat", id: d["thread"]!, ...(d["title"] ? { title: d["title"] } : {}) });
    else if (b.classList.contains("cm-stop")) return void stopAnswer(d["thread"]!, d["agent"]!);
    else return;
    draw();
  };

  el.onsubmit = (e) => {
    e.preventDefault();
    void rename(new FormData(e.target as HTMLFormElement).get("name") as string);
  };

  async function load(): Promise<void> {
    const mine = ++reading;
    stop();
    if (state === "failed") state = "loading";
    draw();
    try {
      const [list, warned, names] = await Promise.all([
        ctx.data.get("compute.list", {}) as Promise<Machine[] | null>,
        (ctx.data.get("compute.alerts", {}) as Promise<Alert[] | null>).catch(() => null),
        (ctx.data.get("session.principals", {}) as Promise<Who[] | null>).catch(() => null),
      ]);
      if (!alive || mine !== reading) return;
      if (!list) throw new Error("no answer");
      [machines, alerts, who, state] = [list, warned, names ?? [], "ready"];
      for (const m of current()) readOne(m.machineId);
    } catch (e) {
      if (!alive || mine !== reading) return;
      // a later look that fails keeps what is on the screen
      if (state !== "ready") [state, why] = ["failed", (e as { sentence?: string }).sentence ?? "Couldn't load your computers."];
    }
    draw();
    stop = ctx.later(AGAIN, () => void load());
  }

  draw();
  void load();
  const internet = mountInternet($(".cm-net"), first);
  return {
    update(next: Partial<SurfaceCtx>) {
      ctx = { ...ctx, ...next };
      if (next.view === "internet") toInternet = true;
      internet.update(ctx);
      draw();
    },
    unmount() {
      alive = false;
      internet.unmount();
      stop();
      el.onclick = null;
      el.onsubmit = null;
      el.innerHTML = "";
    },
  };
}
