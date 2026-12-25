// Step 6, chats: the apps with chats on this computer stand on the line; one press brings the chosen ones in. It goes on after the page has left, newest first.
// env.chats is a ChatFinder: desktopSessionImporter() (client/src/session-import/desktop.ts) with the app's clock as `now`. Without one (a phone or a browser) the page only asks what the person does.
import { sessionApp } from "../../../../client/src/session-import/apps.ts";
import type { SessionApp } from "../../../../client/src/session-import/apps.ts";
import { confirmedSessionInput } from "../../../../client/src/session-import/confirm.ts";
import type { SessionImporter } from "../../../../client/src/session-import/desktop.ts";
import type { SessionSource } from "../../../../client/src/session-import/parse.ts";
import { modifiedAt } from "../../../../client/src/session-import/when.ts";
import { BRAND_MARKS } from "../brand-marks.ts";
import { esc as E } from "../esc.ts";
import { remembered } from "./remembered.ts";
import type { Call, Facts, Step, StepCtx } from "./types.ts";

export interface ChatFinder extends Pick<SessionImporter, "discover" | "preview">, Partial<Pick<SessionImporter, "unreadable">> {
  now(): number;
}
export interface Brought {
  brought: number;
  failed: number;
}

/** How many the next page waits for, and how many the person's AI reads the start of. */
export const NEWEST = 80;
const EAT_MS = 950;
const TYPED_MS = 400;
const APPS: readonly SessionApp[] = ["claude", "codex", "cowork", "grok", "opencode"];

let newest: Promise<Brought> = Promise.resolve({ brought: 0, failed: 0 });
/** Settles when the newest chats of the last press are in (all of them when there are fewer). The rest keep coming. */
export const newestBrought = (): Promise<Brought> => newest;

const when = (s: SessionSource): number => modifiedAt(s.updatedAt);

// The server keeps one copy of a chat however often it is sent, so pressing again is safe.
function bring(finder: ChatFinder, call: Call, list: readonly SessionSource[]): void {
  const todo = [...list].sort((a, b) => when(b) - when(a));
  const count: Brought = { brought: 0, failed: 0 };
  let ready!: (b: Brought) => void;
  newest = new Promise((r) => { ready = r; });
  void (async () => {
    for (const [i, source] of todo.entries()) {
      if (i === NEWEST) ready({ ...count });
      try {
        const session = await finder.preview(source);
        if (session.messages.length) {
          await call("sessions.import", confirmedSessionInput({ source, session, at: finder.now() }, finder.now()));
          count.brought++;
        }
      } catch {
        count.failed++; // one unreadable or refused chat does not stop the others; the next page says how many
      }
    }
    ready({ ...count });
  })();
}

const num = (n: number): string => n.toLocaleString("en-US");
const chats = (n: number): string => `${num(n)} chat${n === 1 ? "" : "s"}`;

function mark(app: SessionApp): string {
  const { mark: key, name } = sessionApp(app);
  const brand = (BRAND_MARKS as Record<string, readonly [string, string] | undefined>)[key];
  return brand
    ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${brand[0]}" fill="${brand[1]}" fill-rule="${key === "grok" ? "evenodd" : "nonzero"}"/></svg>`
    : `<b aria-hidden="true">${E(name[0]!)}</b>`;
}

type Account = { provider?: string; kind?: string; usable?: boolean };
const AI: Record<string, string> = { "claude-code": "Claude", anthropic: "Claude", codex: "ChatGPT", openai: "ChatGPT", grok: "Grok", xai: "Grok" };
/** Which AI will do the reading. It is chosen as the server chooses it (modules/import/handlers/learn.ts, reader): a subscription before a key. */
async function reader(call: Call): Promise<string> {
  try {
    const usable = (((await call("engine.models_catalog", {})) as { accounts?: Account[] } | null)?.accounts ?? []).filter((a) => a.usable);
    const account = usable.find((a) => a.kind === "subscription") ?? usable[0];
    return AI[account?.provider ?? ""] ?? "Your AI";
  } catch {
    return "Your AI"; // the sentence is still true without the name
  }
}

/** Old chats live only in a person's own Personal Space, so anywhere else none are offered. A server that can not say is treated as personal: bringing refuses there anyway. */
async function company(call: Call): Promise<boolean> {
  try {
    return ((await call("sessions.list", { limit: 1 })) as { personalOnly?: boolean } | null)?.personalOnly === true;
  } catch {
    return false;
  }
}

/** Says which apps' chats are there and can not be read, or nothing. An app that is too old to be asked says nothing. */
async function blocked(finder: ChatFinder): Promise<string> {
  try {
    const names = (await finder.unreadable?.() ?? []).map((a) => sessionApp(a).name);
    const last = names.pop();
    return last ? `The chats of ${names.length ? `${names.join(", ")} and ` : ""}${last} could not be read.` : "";
  } catch {
    return ""; // the chats that were found still come in
  }
}

const SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';

type Target = { dataset?: Record<string, string>; value?: string; closest?(s: string): Target | null };
type Ev = { target: Target; key?: string; isComposing?: boolean; preventDefault?(): void };

export const chatsStep: Step = {
  key: "chats",
  open(c: StepCtx) {
    const call = c.call;
    const finder = call ? c.env.chats as ChatFinder | null | undefined : null;
    
    const off = new Set<string>();
    let found: SessionSource[] = [];
    let ai = "Your AI";
    let unread = "";
    let view: "look" | "pick" | "tell" | "failed" = "look";
    let menu = false, leaving = false, turn = 0, told = c.facts.about ?? "";

    /** An answer given now takes the place of what the last page was going to show. */
    const fresh = (): Partial<Facts> => (c.facts.known ? { known: false } : {});
    const hello = (): void => {
      const you = c.facts.name.trim().split(/\s+/)[0] ?? "";
      c.head(`Hi${you ? ` ${you}` : ""}, I’m ${c.facts.agent?.name || "your agent"}.`, "Is this the AI you use today?");
    };
    const apps = (): SessionApp[] => APPS.filter((a) => found.some((s) => s.provider === a));
    const of = (a: SessionApp): number => found.filter((s) => s.provider === a).length;
    const chosen = (): SessionSource[] => found.filter((s) => !off.has(s.provider));

    function drawFloor(): void {
      const list = view === "pick" ? apps() : [];
      const n = list.length;
      const tiles = list.map((a, i) => {
        const x = n > 4 ? -110 + i * 96 : 90 - (n - 1) * 60 + i * 120;
        return `<button type="button" class="ap wl-ch" data-a="app" data-k="${a}" aria-pressed="${!off.has(a)}" style="--x:${x}px;--n:${(i - (n - 1) / 2).toFixed(1)};--d:${(i * 0.09).toFixed(2)}s"><i>${mark(a)}</i><span class="t">${E(sessionApp(a).name)}<span>${chats(of(a))}</span></span></button>`;
      });
      c.floor.innerHTML = tiles.join(""); // standard-ok: fixed words, drawings and counts
    }

    function drawUnder(): void {
      const warn = unread ? `<p class="hint" role="status">${E(unread)}</p>` : "";
      if (view === "look") {
        c.under.innerHTML = '<p class="left" role="status">Looking for your chats…</p>'; // standard-ok: fixed words
      } else if (view === "failed") {
        c.under.innerHTML = '<p class="hint" role="alert">The chats on this computer could not be read.</p><div class="act"><button type="button" class="go" data-a="again">Try again</button><button type="button" class="lk" data-a="later">Later</button></div>'; // standard-ok: fixed words
      } else if (view === "tell") {
        c.under.innerHTML = `${warn}<div class="box"><input data-k="told" placeholder="I run a small design studio" aria-label="What you do" autocomplete="off" maxlength="200" value="${E(told)}"><button type="button" data-a="send" aria-label="Send">${SEND}</button></div>`; // standard-ok: the typed words are escaped
      } else {
        const total = chosen().length;
        const reads = !total ? "" : `${E(ai)} reads how ${total === 1 ? "it" : `the newest ${num(Math.min(total, NEWEST))}`} began, once. Chats between agents stay out.`;
        const rest = APPS.filter((a) => !apps().includes(a)).map((a) => `<p>${E(sessionApp(a).name)}<span>Not on this computer</span></p>`).join("");
        c.under.innerHTML = `${warn}<p class="left">${reads}</p><div class="act"><button type="button" class="go" data-a="bring"${total && !leaving ? "" : " disabled"}>${total ? `Bring ${chats(total)}` : "Nothing picked"}</button>` + // standard-ok: fixed words and counts; the AI's name is escaped
          `<div class="wl-ch-more"><button type="button" class="lk" data-a="more" aria-expanded="${menu}"${leaving ? " disabled" : ""}>Another app</button><div class="menu wl-ch-menu"${menu ? "" : " hidden"}>${rest}<p>Chats from chatgpt.com and claude.ai come with the file you can export there.</p></div></div>` +
          `<button type="button" class="lk" data-a="none"${leaving ? " disabled" : ""}>None of these</button></div>`;
      }
    }
    const draw = (): void => { drawFloor(); drawUnder(); };

    /** Nobody is asked what their Memory already says: the last page shows it, to correct. Who comes back from there does get the question. */
    async function tell(): Promise<void> {
      if (call && !c.facts.known) {
        leaving = true; // Memory may be slow to answer: until then a second press would start something else
        if (view === "look") c.under.innerHTML = ""; // nothing is looked for here (any more)
        else drawUnder();
        c.who("thinking");
        const known = await remembered(call).catch(() => []);
        if (c.signal.aborted) return;
        if (known.length) return c.done({ apps: [], about: "", known: true });
        leaving = false;
        c.who("awake");
      }
      view = "tell";
      c.head("What do you do?");
      draw();
      (c.under.querySelector("[data-k=told]") as { focus?(): void } | null)?.focus?.();
    }

    async function look(): Promise<void> {
      view = "look";
      draw();
      const elsewhere = await company(call!);
      if (c.signal.aborted) return;
      if (elsewhere) return tell();
      hello();
      try {
        const [list, name, warning] = await Promise.all([finder!.discover(), reader(call!), blocked(finder!)]);
        if (c.signal.aborted) return;
        found = list;
        ai = name;
        unread = warning;
      } catch {
        if (c.signal.aborted) return;
        view = "failed";
        draw();
        return;
      }
      if (!found.length) return tell();
      view = "pick";
      draw();
    }

    function go(): void {
      const list = chosen();
      if (leaving || !list.length) return;
      leaving = true;
      bring(finder!, call!, list);
      for (const tile of Array.from(c.floor.querySelectorAll(".ap"))) if (!off.has((tile as HTMLElement).dataset["k"] ?? "")) tile.classList.add("eat");
      c.who("thinking");
      const names = apps().filter((a) => !off.has(a)).map((a) => sessionApp(a).name);
      c.after(EAT_MS, () => c.done({ apps: names, ...fresh() }));
    }

    function send(): void {
      const words = told.trim();
      if (words) c.done({ apps: [], about: words, ...fresh() } as Partial<Facts>);
    }

    /** What is typed and not sent yet stays with the person's place, so closing the app does not lose it. */
    function typed(words: string): void {
      told = words;
      const mine = ++turn;
      c.after(TYPED_MS, () => { if (mine === turn) void c.set({ about: told }); });
    }

    const press = (e: Ev): void => {
      const t = e.target.closest?.("[data-a]") ?? null;
      const a = t?.dataset?.["a"];
      if (!a || leaving) return;
      if (a === "app") {
        const k = t!.dataset!["k"]!;
        if (!off.delete(k)) off.add(k);
        draw();
      } else if (a === "bring") go();
      else if (a === "more") { menu = !menu; drawUnder(); }
      else if (a === "none") void tell();
      else if (a === "send") send();
      else if (a === "again") void look();
      else if (a === "later") c.later();
    };
    const on = { signal: c.signal };
    c.floor.addEventListener("click", press as unknown as EventListener, on);
    c.under.addEventListener("click", press as unknown as EventListener, on);
    c.under.addEventListener("input", ((e: Ev) => { if (e.target.dataset?.["k"] === "told") typed(e.target.value ?? ""); }) as unknown as EventListener, on);
    c.under.addEventListener("keydown", ((e: Ev) => {
      if (e.key === "Enter" && !e.isComposing && e.target.dataset?.["k"] === "told") { e.preventDefault?.(); send(); }
      else if (e.key === "Escape" && menu) { menu = false; drawUnder(); }
    }) as unknown as EventListener, on);

    if (finder) void look();
    else void tell();
  },
};
