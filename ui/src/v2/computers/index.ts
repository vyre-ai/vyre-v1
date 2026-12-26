// Compute Manager: four bands that never move. One sentence, every computer, the time, and one panel:
// now it lists who is working where, a period draws how busy each computer was.
import type { Surface, SurfaceCtx } from "../surface.ts";
import { esc } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import { chartActs, chartHtml, NAMES_BESIDE } from "./chart.ts";
import { drawing, kindOf } from "./draw.ts";
import type { Alert, Machine, One, Range, Who, Work } from "./queries.ts";

export type { Queries } from "./queries.ts";

const WHEN: [Range | "", string][] = [["", "Now"], ["24h", "24 hours"], ["7d", "7 days"], ["30d", "30 days"]];
const AGAIN = 30_000; // the computers report this often
const LIMIT = 60_000; // after this a computer counts as unreadable and may be asked again
const KIND: Record<Work["kind"], string> = { turn: "Answering", site: "Website", automation: "Automation" };

const nameOf = (m: Machine): string => m.nickname || m.name;
// only a turn's minutes say how long it has run; for a site or automation they count from its last edit
const lasted = (min: number): string => (min < 1 ? "just started" : min < 90 ? `${min} min` : `${Math.round(min / 60)} h`);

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
  let who: Who[] = [];
  let range: Range | "" = "";
  let chosen: string | null = null;

  el.innerHTML = `<section class="cm"><div class="cm-say" aria-live="polite"></div><div class="cm-pcs" role="group" aria-label="Computers"></div><div class="cm-bar" role="group" aria-label="Which time to show"></div><div class="cm-panel"></div></section>`;
  const $ = (q: string): HTMLElement => el.querySelector<HTMLElement>(q)!;

  /** Writes only when something changed, so what a person is pointing at or has focused is not replaced. */
  const put = (into: HTMLElement, html: string): boolean => {
    if (into.dataset["h"] === html) return false;
    into.dataset["h"] = html;
    into.innerHTML = html; // standard-ok: every value in it goes through esc()
    return true;
  };

  function sentence(): void {
    const a = alerts?.find((x) => !chosen || x.machineId === chosen);
    const away = machines.filter((m) => !m.online && (!chosen || m.machineId === chosen));
    const say =
      state !== "ready" || !machines.length ? ""
      : a ? `<h1 title="${esc([a.detail, a.next].filter(Boolean).join(" "))}">${esc(a.title)}</h1>`
      : away.length ? `<h1>${esc(away.length === 1 ? `${nameOf(away[0]!)} is not connected.` : `${away.length} computers are not connected.`)}</h1>`
      : alerts ? `<h1 class="quiet">All good.</h1>` : "";
    put($(".cm-say"), say);
  }

  /** The agents working on a computer sit on it. */
  function crew(m: Machine): string {
    const here = [...new Set((ones.get(m.machineId)?.work ?? []).flatMap((w) => (w.agentId ? [w.agentId] : [])))].slice(0, 3);
    return here.length ? `<span class="cm-crew">${here.map((a) => `<span class="v2-faces" title="${esc(who.find((x) => x.id === a)?.name ?? "")}">${faceSvg(a, 40, "working")}</span>`).join("")}</span>` : "";
  }

  function computers(): void {
    const line = $(".cm-pcs");
    const fresh = put(
      line,
      machines
        .map((m, i) => {
          const id = esc(m.machineId);
          return `<button class="cm-pc${m.online ? "" : " off"}${chosen && chosen !== m.machineId ? " pale" : ""}" data-pc="${id}" aria-pressed="${chosen === m.machineId}"><span class="cm-body">${crew(m)}${drawing(kindOf(m), `cm-c${i}`)}</span><b>${esc(nameOf(m))}</b><small>${m.online ? "" : "not connected"}</small></button>`;
        })
        .join(""),
    );
    for (const b of Array.from(line.querySelectorAll<HTMLElement>(".cm-pc"))) {
      const m = machines.find((x) => x.machineId === b.dataset["pc"]);
      const use = b.querySelector<SVGRectElement>(".use")!;
      use.style.transform = `translateY(${Number(use.getAttribute("height")) * (1 - (m?.online ? (m.load?.cpuPct ?? 0) : 0) / 100)}px)`;
      if (fresh)
        b.onclick = () => {
          chosen = chosen === b.dataset["pc"] ? null : b.dataset["pc"]!;
          draw();
          line.querySelector<HTMLElement>(`[data-pc="${CSS.escape(b.dataset["pc"]!)}"]`)?.focus();
        };
    }
  }

  function bar(): void {
    const at = $(".cm-bar");
    if (!put(at, WHEN.map(([k, n]) => `<button data-when="${k}" aria-pressed="${range === k}">${n}</button>`).join(""))) return;
    for (const b of Array.from(at.querySelectorAll<HTMLElement>("button")))
      b.onclick = () => {
        range = b.dataset["when"] as Range | "";
        draw();
        at.querySelector<HTMLElement>(`[data-when="${range}"]`)?.focus();
      };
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
    // a busy computer of someone else is not an idle one: say why it shows nothing
    const note = unreadNote(shown) + ownerNote(shown.filter((m) => m.online));
    if (!rows.length) {
      const one = chosen ? shown[0] : undefined;
      return note || `<p class="cm-empty">${one ? `Nothing is running on ${esc(nameOf(one))}.` : "Nothing is running."}</p>`;
    }
    return (
      rows
        .map(({ m, w }) => {
          const agent = w.agentId ? who.find((x) => x.id === w.agentId) : undefined;
          const face = w.agentId ? `<span class="v2-faces" title="${esc(agent?.name ?? "")}">${faceSvg(w.agentId, 32, "working")}</span>` : "<span></span>";
          return `<div class="cm-job">${face}<b>${esc(w.what || KIND[w.kind])}</b><span class="cm-where">${esc(nameOf(m))}</span><span class="cm-time">${w.kind === "turn" ? lasted(w.minutes) : ""}</span></div>`;
        })
        .join("") + note
    );
  }

  function panel(): void {
    const at = $(".cm-panel");
    if (state === "loading") return void put(at, `<p class="cm-empty">Looking at your computers.</p>`);
    if (state === "failed") {
      if (put(at, `<p class="cm-empty">${esc(why)}</p><button class="cm-again">Try again</button>`)) at.querySelector<HTMLElement>(".cm-again")!.onclick = () => void load();
      return;
    }
    if (!machines.length) return void put(at, `<p class="cm-empty">You have no computers here.</p>`);
    const shown = chosen ? machines.filter((m) => m.machineId === chosen) : machines;
    if (!range) return void put(at, `<div class="cm-jobs">${now(shown)}</div>`);
    // a computer only its owner may see gets no line rather than a wrong one
    const lines = machines.filter((m) => !m.restricted && ones.has(m.machineId)).map((m) => ({ machine: m, name: nameOf(m), points: ones.get(m.machineId)!.series[range as Range] }));
    const note = unreadNote(shown) + ownerNote(shown);
    const any = lines.some((l) => (!chosen || l.machine.machineId === chosen) && l.points.some((p) => p.cpuPct !== undefined));
    const html = any ? `<div class="cm-chart${lines.length > NAMES_BESIDE ? " many" : ""}">${chartHtml(lines, range, chosen)}</div>${note}` : note || `<p class="cm-empty">No reports in this time yet.</p>`;
    if (put(at, html) && any) chartActs(at, lines, range, chosen);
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

  function draw(): void {
    if (!alive) return;
    el.classList.add("v2-computers");
    el.classList.toggle("dark", ctx.theme === "dark");
    if (chosen && !machines.some((m) => m.machineId === chosen)) chosen = null;
    sentence();
    computers();
    bar();
    panel();
  }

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
      for (const m of list) readOne(m.machineId);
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
  return {
    update(next: Partial<SurfaceCtx>) {
      ctx = { ...ctx, ...next };
      draw();
    },
    unmount() {
      alive = false;
      stop();
      el.innerHTML = "";
    },
  };
}
