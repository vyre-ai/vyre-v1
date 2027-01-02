// A page an agent published, running in Files: the page itself in a closed frame, who changed it last, and every version with its writer and model. It draws the newest version by itself.
// Every word from the product is outside text and goes through esc(). The frame holds only the address the server handed to this person.
import { whoName } from "../../../../lib/who.ts";
import { artifactAddress } from "../../../../apps/app/src/places/chats/mounts/artifact-address.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { when } from "../files/view.ts";
import { closestEl, esc as E, motionOK, setMarkup } from "./dom.ts";
import { w } from "./dom.ts";
import type { LivePage, PageVersion } from "./types.ts";
import { shape } from "../shape.ts";

/** Only an address a server of this product hands out: https, or a Space on this computer. No sign-in in it. */
export function pageUrlOk(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  return u.protocol === "https:" || (u.protocol === "http:" && /^(.*\.)?localhost$/.test(u.hostname));
}

const writer = (v: PageVersion): string => `${v.by ? whoName(v.by, v.byName) : (v.byName ?? "Someone")}${v.model ? ` with ${v.model}` : ""}`;

export function mountLivePage(el: HTMLElement, ctx0: SurfaceCtx): Surface & { hint(): string } {
  let ctx = ctx0;
  let gone = false;
  let gen = 0;
  let page: LivePage | null = null;
  let failed = "";
  let open = false;
  let off: () => void = () => undefined;
  const ac = new AbortController();
  const root = el.ownerDocument.createElement("div");
  const head = el.ownerDocument.createElement("div");
  const stage = el.ownerDocument.createElement("div");
  const still = !motionOK() || (ctx.start ?? []).includes("still");
  root.className = "vvw lvp" + (still ? " still" : "");
  head.className = "lvp-head";
  stage.className = "hfx lvp-stage";
  root.append(head, stage);
  el.replaceChildren(root);

  const draw = (): void => {
    root.classList.toggle("dark", ctx.theme === "dark");
    if (failed || !page) {
      stage.hidden = true;
      setMarkup(head, failed ? `<p class="oth">${E(failed)} ${w("retry", "Try again")}</p>` : shape("rows", 3));
      return;
    }
    stage.hidden = false;
    const v = page.versions;
    const top = v[0];
    const line = top ? `${E(writer(top))} changed it ${E(when(top.at, ctx.now()).replace(/^Just now$/, "just now").replace(/^Yesterday$/, "yesterday").replace(/^(\d+ [A-Z])/, "on $1"))}.` : "";
    const list = open && v.length
      ? `<div class="vl rise"><ul>${v.map((x) => `<li class="vr"><span class="vn tn">Version ${x.n}</span><span class="vw">${E(writer(x))}, ${E(when(x.at, ctx.now()))}.${x.note ? ` ${E(x.note)}` : ""}</span></li>`).join("")}</ul></div>`
      : "";
    setMarkup(head, `<h1 class="hs"><span class="fn">${E(page.title)}</span>. ${line}</h1>${top ? `<p class="sub">${w("vers", `Version ${top.n}`)}.</p>` : ""}${list}`);
  };

  const frame = (url: string): void => {
    if (!pageUrlOk(url)) {
      failed = "This page could not be shown.";
      return;
    }
    const fr = el.ownerDocument.createElement("iframe");
    fr.className = "hfx-fr";
    fr.title = page?.title ?? "Page";
    fr.referrerPolicy = "no-referrer";
    fr.setAttribute("sandbox", "allow-scripts allow-forms allow-popups allow-downloads");
    // asked for as a framed page, as chat does: without it the page host's cookie is dropped and the owner is refused
    fr.src = artifactAddress({ path: "", url }, undefined, true);
    stage.replaceChildren(fr);
  };

  // A page an agent is still publishing is named in the chat before the server can hand it out: "no such page" is waited out before it is said.
  const WAITS = [500, 1000, 2000, 3000, 4000];
  let tries = 0;

  /** Each open asks for a new one-time address, so the frame is made again only for a newer version. */
  async function load(): Promise<void> {
    const g = ++gen;
    failed = "";
    try {
      const got = (await ctx.data.get("page.open", { id: ctx.id })) as LivePage | null;
      if (gone || g !== gen) return;
      if (!got) failed = "That page is not here.";
      else {
        const newer = !page || got.updatedAt !== page.updatedAt || !stage.firstChild;
        page = got;
        if (newer) frame(got.url);
      }
    } catch (e) {
      if (gone || g !== gen) return;
      const wait = !page && (e as { code?: string }).code?.endsWith("not_found") ? WAITS[tries++] : undefined;
      if (wait !== undefined) {
        ctx.later(wait, () => {
          if (!gone && g === gen) void load();
        });
        return;
      }
      failed = (e as { sentence?: string }).sentence ?? "The page could not be opened.";
    }
    root.dataset["ready"] = "1";
    draw();
  }

  head.addEventListener(
    "click",
    (e) => {
      const b = closestEl(e.target, "[data-a]");
      if (!b) return;
      if (b.dataset["a"] === "vers") {
        open = !open;
        draw();
      } else if (b.dataset["a"] === "retry") {
        page = null;
        tries = 0;
        draw();
        void load();
      }
    },
    { signal: ac.signal },
  );
  head.addEventListener(
    "keydown",
    (e) => {
      if ((e.key === "Enter" || e.key === " ") && (e.target as HTMLElement).getAttribute("role") === "button") {
        e.preventDefault();
        (e.target as HTMLElement).click();
      }
    },
    { signal: ac.signal },
  );

  const watch = (): void => {
    off = ctx.data.watch("page.changed", { id: ctx.id }, (v) => {
      const got = v as { updatedAt?: number; gone?: boolean } | null;
      if (got?.gone) {
        gen++;
        page = null;
        failed = "That page is not here.";
        stage.replaceChildren();
        draw();
        return;
      }
      const at = got?.updatedAt;
      if (page && at !== undefined && at !== page.updatedAt) void load();
    });
  };
  draw();
  void load();
  watch();

  return {
    update(p) {
      const before = ctx.id;
      ctx = { ...ctx, ...p };
      if (ctx.id !== before) {
        page = null;
        tries = 0;
        off();
        stage.replaceChildren();
        void load();
        watch();
      }
      draw();
    },
    hint: () => "Ask an agent to change this page",
    unmount() {
      gone = true;
      off();
      ac.abort();
      el.replaceChildren();
    },
  };
}
