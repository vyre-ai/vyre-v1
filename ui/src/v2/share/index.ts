// The one Share window, for any screen. It says who can open the thing before anything is changed; a choice works at once and can be undone.
import { esc } from "../esc.ts";
import type { SurfaceCtx } from "../surface.ts";
import { EVERYONE, line, outcome, readShares } from "./model.ts";
import type { Direct, Mode, Shares, Subject } from "./model.ts";
import { shape } from "../shape.ts";
import { why } from "../why.ts";

export interface ShareOf {
  resource: { type: "file" | "folder" | "record" | "thread" | "automation"; id: string };
  name: string;
  /** Where the thing can be opened again, for Copy link. Absent: no such button. */
  link?: string | undefined;
}
interface Person {
  id: string;
  kind: string;
  name: string;
  private?: boolean;
}

const CHECK = '<svg class="ck" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5 10 17.5 19 7"/></svg>';
/** A list longer than this gets a box to find a name in. */
const FIND_FROM = 9;

/** The sentence the window opens with, for a page that shows who can see a thing without opening it. */
export async function whoCanSee(data: SurfaceCtx["data"], resource: ShareOf["resource"]): Promise<string> {
  const [who, all, where, of] = await Promise.all([data.get("share.me"), data.get("share.people"), data.get("share.space"), data.get("share.of", { resource })]);
  const me = (who as { principal?: { id?: string } } | null)?.principal?.id ?? "";
  const names = new Map(((all as { principals?: Person[] } | null)?.principals ?? []).map((p) => [p.id, p.name]));
  return line(readShares(of, me, names), (where as string | null) || "this Space");
}

export function openShare(o: {
  /** Where the window is put: it must outlive the screen's redraws. */
  host: HTMLElement;
  ctx(): SurfaceCtx;
  what: ShareOf;
  /** What happened, and how to take it back. */
  said(text: string, back?: () => Promise<string>): void;
  closed?(): void;
}): { close(): void } {
  const { resource, name, link } = o.what;
  const data = (): SurfaceCtx["data"] => o.ctx().data;
  const box = o.host.ownerDocument.createElement("dialog");
  box.setAttribute("role", "dialog");
  box.setAttribute("data-closes", "");
  box.className = "v2 v2-share"; // the colours come with it, wherever it is put
  box.dataset["theme"] = o.ctx().theme;
  box.setAttribute("aria-label", `Share ${name}`);
  let shares: Shares | null = null;
  let before: readonly Direct[] = [];
  let people: Person[] = [];
  let me = "";
  let space = "";
  let picking = false;
  let busy = false;
  let changed = false;
  let failed = "";
  let find = "";
  let gone = false;

  const read = async (): Promise<Shares> =>
    readShares(await data().get("share.of", { resource }), me, new Map(people.map((p) => [p.id, p.name])), new Set(people.filter((p) => p.private).map((p) => p.id)));

  const option = (mode: Mode, title: string, note: string): string => {
    const on = (picking ? "people" : shares!.mode) === mode;
    return `<button class="opt" role="radio" aria-checked="${on}" data-s="${mode}"${shares!.canShare && !busy ? "" : " disabled"}><span><b>${esc(title)}</b><small>${esc(note)}</small></span>${on ? CHECK : ""}</button>`;
  };
  const rows = (): string => {
    const has = new Set(shares!.direct.map((d) => d.subject.id));
    const q = find.trim().toLowerCase();
    const list = people.filter((p) => p.id !== me && (p.kind === "person" || p.kind === "agent") && !p.private && p.name.toLowerCase().includes(q));
    if (!list.length) return `<p class="none">${q ? "Nobody by that name." : "There is nobody else here yet."}</p>`;
    // an automation can also be handed over for changing; anything else is changed where it lives
    const may = (id: string): string => {
      const d = resource.type === "automation" ? shares!.direct.find((x) => x.subject.id === id) : undefined;
      if (!d) return "";
      const on = d.level === "edit" || d.level === "manage";
      return `<button class="may" role="switch" aria-checked="${on}" data-may="${esc(id)}"${shares!.canShare && !busy && d.level !== "manage" ? "" : " disabled"}>Can change</button>`;
    };
    return list
      .map((p) => `<div class="pr"><button class="pick" role="checkbox" aria-checked="${has.has(p.id)}" data-id="${esc(p.id)}" data-kind="${esc(p.kind)}"${shares!.canShare && !busy ? "" : " disabled"}><span><b>${esc(p.name)}</b><small>${p.kind === "agent" ? "Agent" : "Person"}</small></span>${has.has(p.id) ? CHECK : ""}</button>${may(p.id)}</div>`)
      .join("");
  };
  function html(): string {
    const head = `<h2>${esc(`Share ${name}`)}</h2><p class="sub">Choose who can open it. You can change this any time.</p>`;
    const foot = `<div class="ft">${link && o.ctx().copy ? '<button class="bt" data-s="link">Copy link</button>' : ""}<span></span><button class="bt" data-shut data-s="close">${changed ? "Done" : "Cancel"}</button></div>`;
    const alert = failed ? `<p class="bad" role="alert">${esc(failed)}</p>` : "";
    if (!shares) return head + (alert || shape("rows", 3)) + foot;
    const why = shares.canShare ? (shares.fromFolder ? "Some get in through its folder. Change that on the folder." : "") : "Only the owner can change who sees it.";
    const list = shares.canShare && (picking || shares.mode === "people");
    return (
      head +
      `<p class="who" role="status">${esc(line(shares, space))}</p>` +
      (why ? `<p class="sub">${esc(why)}</p>` : "") +
      alert +
      (shares.canShare ? `<div role="radiogroup" aria-label="Who can open it">${option("only", "Only you", "Personal. It stays in your own list.")}${option("people", "People you pick", "They see it under Shared with me.")}${option("everyone", `Everyone in ${space}`, "It joins the Space list.")}</div>` : "") +
      (list ? `<div class="ppl">${people.length >= FIND_FROM ? `<input class="find" placeholder="Find a name" aria-label="Find a name" value="${esc(find)}">` : ""}<div class="rows">${rows()}</div></div>` : "") +
      foot
    );
  }
  function draw(): void {
    if (gone) return;
    const top = box.querySelector(".rows")?.scrollTop ?? 0;
    const at = box.ownerDocument.activeElement as HTMLElement | null;
    const mark = at && box.contains(at) ? (at.dataset["id"] ? `[data-id="${CSS.escape(at.dataset["id"])}"]` : at.dataset["s"] ? `[data-s="${at.dataset["s"]}"]` : at.classList.contains("find") ? ".find" : "") : "";
    box.innerHTML = `<div class="in">${html()}</div>`; // standard-ok: every value in html() goes through esc()
    const list = box.querySelector(".rows");
    if (list) list.scrollTop = top;
    const back = mark ? box.querySelector<HTMLElement>(mark) : null;
    back?.focus({ preventScroll: true });
    if (back instanceof HTMLInputElement) back.setSelectionRange(find.length, find.length);
  }

  let step = 0;
  const key = (s: Subject): string => `share-${resource.id}-${s.id}-${o.ctx().now()}-${++step}-${crypto.randomUUID()}`;
  const add = (subject: Subject, level: string): Promise<unknown> => data().act("share.add", { resource, subject, level, idempotencyKey: key(subject) });
  const remove = (d: Direct): Promise<unknown> => data().act("share.remove", { grantId: d.grantId });
  const level = resource.type === "automation" ? "use" : "view";

  /** Make the shares on the thing be `want`, then read them again. A refusal is said here and nothing is ticked that did not happen. */
  async function change(run: (now: Shares) => Promise<unknown>): Promise<boolean> {
    if (!shares || busy) return false;
    busy = true;
    failed = "";
    draw();
    let done = true;
    try {
      await run(shares);
      changed = true;
    } catch (e) {
      done = false;
      failed = why(e);
    }
    try {
      shares = await read();
    } catch (e) {
      failed = why(e);
      done = false;
    }
    busy = false;
    draw();
    return done;
  }

  /** Put the shares back as they were when the window opened. */
  async function restore(was: readonly Direct[]): Promise<string> {
    const now = await read();
    const same = (a: Direct, b: Direct): boolean => a.subject.id === b.subject.id && a.level === b.level;
    for (const d of now.direct) if (!was.some((w) => same(w, d))) await remove(d);
    for (const w of was) if (!now.direct.some((d) => same(w, d))) await add(w.subject, w.level);
    const then = await read();
    return then.mode === "only" && !then.others.length ? `Only you can see ${name} again.` : `${name} is shared as it was before.`;
  }

  function close(): void {
    if (gone) return;
    gone = true;
    box.remove();
    if (changed && shares) {
      const was = before;
      o.said(outcome(shares, name, space), () => restore(was));
    }
    o.closed?.();
  }

  async function choose(mode: Mode): Promise<void> {
    if (mode === "people") {
      picking = true;
      // picking people means not everyone
      const all = shares?.direct.filter((d) => d.subject.id === EVERYONE.id) ?? [];
      if (all.length) await change(() => Promise.all(all.map(remove)));
      else draw();
      return;
    }
    picking = false;
    const done = await change((now) => (mode === "only" ? Promise.all(now.direct.map(remove)) : add(EVERYONE, level)));
    if (done) close();
  }

  box.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
  box.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  });
  box.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (!t.classList.contains("find")) return;
    find = t.value;
    draw();
  });
  box.addEventListener("click", (e) => {
    e.stopPropagation();
    if (e.target === box) return close(); // the dimmed page around it
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b) return;
    const s = b.dataset["s"];
    const may = b.dataset["may"];
    if (may) {
      void change((now) => {
        const d = now.direct.find((x) => x.subject.id === may);
        return d ? add(d.subject, d.level === "edit" ? level : "edit") : Promise.resolve();
      });
      return;
    }
    if (s === "close") close();
    else if (s === "link") void o.ctx().copy?.(link ?? "").then(
      () => {
        b.textContent = "Copied";
      },
      () => {
        failed = "The link could not be copied.";
        draw();
      },
    );
    else if (s === "only" || s === "people" || s === "everyone") void choose(s);
    else if (b.classList.contains("pick")) {
      const subject = { kind: b.dataset["kind"] ?? "person", id: b.dataset["id"] ?? "" };
      picking = true;
      void change((now) => {
        const held = now.direct.filter((d) => d.subject.id === subject.id);
        return held.length ? Promise.all(held.map(remove)) : add(subject, level);
      });
    }
  });

  o.host.appendChild(box);
  draw();
  box.showModal();
  void (async () => {
    try {
      const [who, all, where] = await Promise.all([data().get("share.me"), data().get("share.people"), data().get("share.space")]);
      me = (who as { principal?: { id?: string } } | null)?.principal?.id ?? "";
      people = (all as { principals?: Person[] } | null)?.principals ?? [];
      space = (where as string | null) || "this Space";
      shares = await read();
      before = shares.direct;
    } catch (e) {
      failed = why(e);
    }
    draw();
    box.querySelector<HTMLElement>("[aria-checked=true], [data-s=close]")?.focus();
  })();
  return { close };
}
